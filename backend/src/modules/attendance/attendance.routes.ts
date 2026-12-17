import { Router } from 'express';
import { cacheFor } from '../../lib/cache';
import { z } from 'zod';
import { ReviewStatus } from '@prisma/client';
import { env } from '../../config/env';
import { checkoutBlockers } from '../tasks/tasks.routes';
import { prisma } from '../../lib/prisma';
import { badRequest, conflict, forbidden, notFound } from '../../lib/http-error';
import { audit } from '../../lib/audit';
import { minutesBetween, shiftEndFor, shiftStartFor, workDateOf } from '../../lib/time';
import { ah } from '../../middleware/async';
import { ROLES, me, requireRole } from '../../middleware/auth';
import { parse } from '../../middleware/validate';
import { consumePhoto, eventTime } from '../capture/capture.service';
import { notify, notifyRoles } from '../notifications/notifications.service';
import { time as fmtTime } from '../../lib/time';
import { getOffice, resetOffice, setOffice } from '../../lib/office';
import { inServiceArea } from '../../lib/routing';
import { distanceMetres } from '../../lib/geo';

export const attendanceRouter = Router();

const photoSelect = { select: { id: true, flags: true, lat: true, lng: true, accuracyM: true, receivedAt: true, deviceTime: true } } as const;

/** What a technician is still responsible for — shown at check-out so nothing goes unaccounted. */
async function custodySummary(userId: string) {
  const [units, bulk, openTasks] = await Promise.all([
    prisma.serialUnit.findMany({
      where: { holderId: userId, status: { in: ['IN_TRANSIT', 'WITH_TECHNICIAN'] } },
      select: { serialNumber: true, status: true, heldSince: true, item: { select: { name: true } } },
    }),
    prisma.bulkHolding.findMany({
      where: { userId, quantity: { gt: 0 } },
      select: { quantity: true, item: { select: { name: true, unit: true } } },
    }),
    prisma.task.count({ where: { assigneeId: userId, status: 'IN_PROGRESS' } }),
  ]);
  return {
    units: units.map((u) => ({ serialNumber: u.serialNumber, name: u.item.name, status: u.status, heldSince: u.heldSince })),
    bulk: bulk.map((b) => ({ name: b.item.name, unit: b.item.unit, quantity: b.quantity })),
    tasksInProgress: openTasks,
  };
}

attendanceRouter.get(
  '/today',
  cacheFor(10_000, 'user'),
  ah(async (req, res) => {
    const userId = me(req).id;
    const workDate = workDateOf();
    const record = await prisma.attendance.findUnique({
      where: { userId_workDate: { userId, workDate } },
      include: { checkInPhoto: photoSelect, checkOutPhoto: photoSelect },
    });
    res.json({
      workDate,
      shiftStart: shiftStartFor(workDate),
      shiftEnd: shiftEndFor(workDate),
      graceMinutes: env.LATE_GRACE_MINUTES,
      record,
      custody: await custodySummary(userId),
    });
  }),
);

const checklist = z.object({
  uniform: z.literal(true, { error: 'Confirm you are in full company uniform' }),
  idBadge: z.literal(true, { error: 'Confirm you are wearing your staff ID' }),
  safetyBoots: z.literal(true, { error: 'Confirm you are wearing safety boots' }),
  groomed: z.literal(true, { error: 'Confirm you are neat and well groomed' }),
});

const checkInSchema = z.object({ photoId: z.string().min(1), checklist });

attendanceRouter.post(
  '/check-in',
  ah(async (req, res) => {
    const userId = me(req).id;
    if (!ROLES.CHECK_IN.includes(me(req).role)) throw forbidden('Admins do not check in');
    const body = parse(checkInSchema, req.body);
    const now = await eventTime(body.photoId);
    const workDate = workDateOf(now);

    const record = await prisma.$transaction(async (tx) => {
      const existing = await tx.attendance.findUnique({ where: { userId_workDate: { userId, workDate } } });
      if (existing) throw conflict('You have already checked in today', 'ALREADY_CHECKED_IN');
      await consumePhoto(tx, body.photoId, userId, 'CHECK_IN');
      const lateAfter = shiftStartFor(workDate).getTime() + env.LATE_GRACE_MINUTES * 60_000;
      return tx.attendance.create({
        data: {
          userId,
          workDate,
          checkInAt: now,
          checkInPhotoId: body.photoId,
          status: now.getTime() > lateAfter ? 'LATE' : 'PRESENT',
          dressChecklist: body.checklist,
        },
        include: { checkInPhoto: photoSelect },
      });
    });
    const who = me(req).name;
    if (record.status === 'LATE') {
      void notifyRoles(['SUPERVISOR', 'ADMIN'], { type: 'LATE_CHECK_IN', title: `${who} checked in late`, body: `Checked in at ${fmtTime(record.checkInAt)}`, data: { attendanceId: record.id } });
    }
    void flagLocation(record.id, record.checkInPhoto, who, 'in');
    res.status(201).json({ record });
  }),
);

/** Whether a customer-care person sent today's report. */
const careReportSent = async (userId: string) => !!(await prisma.dayReport.findUnique({ where: { submittedById_workDate: { submittedById: userId, workDate: workDateOf() } }, select: { id: true } }));

attendanceRouter.post(
  '/check-out',
  ah(async (req, res) => {
    const userId = me(req).id;
    const { photoId } = parse(z.object({ photoId: z.string().min(1) }), req.body);
    // Technicians report their work before going home: every task given to them finished (or handed back),
    // and the day's report sent
    if (me(req).role === 'TECHNICIAN') {
      const b = await checkoutBlockers(userId);
      if (b.tasks.length) throw conflict(`Finish and report ${b.tasks.length === 1 ? `${b.tasks[0].code} (${b.tasks[0].title})` : `your ${b.tasks.length} tasks`} before checking out, or tell the office you cannot do ${b.tasks.length === 1 ? 'it' : 'them'}`, 'TASKS_NOT_REPORTED');
      if (b.needsDayReport) throw conflict('Send your daily report before checking out', 'DAY_REPORT_MISSING');
    }
    // Customer care send the call-centre report (an uploaded file) before going home
    if (me(req).role === 'CUSTOMER_CARE' && !(await careReportSent(userId))) throw conflict('Upload your call-centre report before checking out', 'DAY_REPORT_MISSING');
    const now = await eventTime(photoId);
    const workDate = workDateOf(now);

    const record = await prisma.$transaction(async (tx) => {
      const existing = await tx.attendance.findUnique({ where: { userId_workDate: { userId, workDate } } });
      if (!existing) throw conflict('You have not checked in today', 'NOT_CHECKED_IN');
      if (existing.checkOutAt) throw conflict('You have already checked out today', 'ALREADY_CHECKED_OUT');
      await consumePhoto(tx, photoId, userId, 'CHECK_OUT');
      return tx.attendance.update({
        where: { id: existing.id },
        data: { checkOutAt: now, checkOutPhotoId: photoId, workedMinutes: minutesBetween(existing.checkInAt, now), checkOutReview: 'PENDING' },
        include: { checkInPhoto: photoSelect, checkOutPhoto: photoSelect },
      });
    });
    if (record.checkOutPhoto) void flagLocation(record.id, record.checkOutPhoto, me(req).name, 'out');
    res.json({ record, custody: await custodySummary(userId) });
  }),
);

/** Before the check-out photo: what still has to be done first (technicians). */
attendanceRouter.get(
  '/checkout-ready',
  ah(async (req, res) => {
    if (me(req).role === 'CUSTOMER_CARE') {
      const needsDayReport = !(await careReportSent(me(req).id));
      return void res.json({ ready: !needsDayReport, tasks: [], needsDayReport });
    }
    if (me(req).role !== 'TECHNICIAN') return void res.json({ ready: true, tasks: [], needsDayReport: false });
    const b = await checkoutBlockers(me(req).id);
    res.json({ ready: !b.tasks.length && !b.needsDayReport, ...b });
  }),
);

/**
 * Tells supervisors and admins when a check-in or check-out was not at the office: how far away it was,
 * or that there was no location, or that the reading was too rough to confirm.
 */
async function flagLocation(attendanceId: string, photo: { flags: string[]; lat: number | null; lng: number | null; accuracyM: number | null }, who: string, step: 'in' | 'out') {
  const what = step === 'in' ? 'Check-in' : 'Check-out';
  const did = step === 'in' ? 'Checked in' : 'Checked out';
  let body: string | null = null;
  if (photo.flags.includes('OUTSIDE_GEOFENCE')) {
    const office = await getOffice();
    const away = office && photo.lat != null && photo.lng != null ? distanceMetres(photo.lat, photo.lng, office.lat, office.lng) : null;
    const far = away == null ? 'away' : away >= 1000 ? `${(away / 1000).toFixed(1)} km` : `${Math.round(away)} m`;
    body = `${did} ${far === 'away' ? 'away from the office' : `${far} from the office`}${photo.accuracyM != null ? ` (GPS ±${Math.round(photo.accuracyM)} m)` : ''}.`;
  } else if (photo.flags.includes('NO_LOCATION')) body = `${did} without GPS location.`;
  else if (photo.flags.includes('LOCATION_UNCONFIRMED')) body = `${did}, but the GPS was too rough to confirm the office (±${Math.round(photo.accuracyM ?? 0)} m).`;
  if (!body) return;
  await notifyRoles(['SUPERVISOR', 'ADMIN'], { type: 'PHOTO_FLAGGED', title: `${what} flagged — ${who}`, body, data: { attendanceId } });
}

attendanceRouter.get(
  '/history',
  ah(async (req, res) => {
    const records = await prisma.attendance.findMany({
      where: { userId: me(req).id },
      orderBy: { workDate: 'desc' },
      take: 60,
    });
    res.json({ records });
  }),
);

/** Where check-in and check-out count as "at the office" (the camera shows the distance to it). */
attendanceRouter.get(
  '/office',
  requireRole(ROLES.STAFF),
  ah(async (_req, res) => {
    res.json({ office: await getOffice() });
  }),
);

/** A supervisor or admin standing at the office sets it from their phone's GPS. */
attendanceRouter.put(
  '/office',
  requireRole(ROLES.MANAGERS),
  ah(async (req, res) => {
    const body = parse(
      z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), radiusM: z.number().int().min(50).max(2000).default(300), name: z.string().trim().min(2).max(120).default('Office') }),
      req.body,
    );
    if (!inServiceArea(body.lat, body.lng)) throw badRequest('That spot is outside Nairobi. Stand at the office, or tap the office on the map.', 'OUTSIDE_SERVICE_AREA');
    const office = await setOffice(body, me(req).id);
    await audit(me(req).id, 'OFFICE_SET', 'Setting', 'office', `Office set to ${body.name} (${body.lat.toFixed(5)}, ${body.lng.toFixed(5)}, ${body.radiusM} m)`);
    res.json({ office });
  }),
);

/** Undo a spot set from a phone by mistake: back to the office address (Kahawa West) or the settings. */
attendanceRouter.delete(
  '/office',
  requireRole(ROLES.MANAGERS),
  ah(async (req, res) => {
    const office = await resetOffice();
    await audit(me(req).id, 'OFFICE_RESET', 'Setting', 'office', office ? `Office reset to ${office.name} (${office.lat.toFixed(5)}, ${office.lng.toFixed(5)})` : 'Office reset; the address could not be found on the map');
    res.json({ office });
  }),
);

/**
 * Daily register: everyone who checked in, plus who is absent. Supervisors and admins; customer care sees
 * who is present or absent (to know who can take a job) but not the check-in and check-out photos.
 */
attendanceRouter.get(
  '/',
  requireRole(ROLES.CARE),
  ah(async (req, res) => {
    const care = me(req).role === 'CUSTOMER_CARE';
    const date = typeof req.query.date === 'string' ? workDateOf(new Date(`${req.query.date}T12:00:00Z`)) : workDateOf();
    const [records, staff] = await Promise.all([
      prisma.attendance.findMany({
        where: { workDate: date },
        orderBy: { checkInAt: 'asc' },
        include: {
          user: { select: { id: true, name: true, staffNo: true, role: true, phone: true } },
          ...(care ? {} : { checkInPhoto: photoSelect, checkOutPhoto: photoSelect }),
        },
      }),
      prisma.user.findMany({
        where: { active: true, role: { in: ROLES.CHECK_IN } },
        select: { id: true, name: true, staffNo: true, role: true, phone: true },
      }),
    ]);
    const present = new Set(records.map((r) => r.userId));
    // No photo links for customer care
    const shown = care ? records.map(({ checkInPhotoId: _in, checkOutPhotoId: _out, ...r }) => r) : records;
    res.json({ workDate: date, records: shown, absent: staff.filter((s) => !present.has(s.id)) });
  }),
);

attendanceRouter.get(
  '/reviews/pending',
  requireRole(ROLES.MANAGERS),
  ah(async (_req, res) => {
    const records = await prisma.attendance.findMany({
      where: { dressReview: 'PENDING' },
      orderBy: { checkInAt: 'desc' },
      take: 100,
      include: { user: { select: { id: true, name: true, staffNo: true } }, checkInPhoto: photoSelect },
    });
    res.json({ records });
  }),
);

const reviewSchema = z.object({
  decision: z.enum([ReviewStatus.APPROVED, ReviewStatus.REJECTED]),
  note: z.string().trim().max(500).optional(),
});

attendanceRouter.post(
  '/:id/review',
  requireRole(ROLES.MANAGERS),
  ah(async (req, res) => {
    const body = parse(reviewSchema, req.body);
    const existing = await prisma.attendance.findUnique({ where: { id: req.params.id } });
    if (!existing) throw notFound('Attendance record');
    const record = await prisma.attendance.update({
      where: { id: existing.id },
      data: { dressReview: body.decision, reviewNote: body.note, reviewedById: me(req).id, reviewedAt: new Date() },
    });
    await audit(me(req).id, `CHECK_IN_${body.decision}`, 'Attendance', record.id, `${body.decision === 'APPROVED' ? 'Approved' : 'Rejected'} a check-in photo${body.note ? `: ${body.note}` : ''}`);
    if (body.decision === 'REJECTED') {
      void notify([record.userId], {
        type: 'DRESS_REJECTED',
        title: 'Dress code not met',
        body: body.note ?? 'Your check-in photo did not meet the company dress code. See your supervisor.',
        data: { attendanceId: record.id },
      });
    }
    res.json({ record });
  }),
);

/** A supervisor approves or rejects the check-out photo (a rejection needs a reason, which the person is told). */
attendanceRouter.post(
  '/:id/review-checkout',
  requireRole(ROLES.MANAGERS),
  ah(async (req, res) => {
    const body = parse(reviewSchema, req.body);
    if (body.decision === 'REJECTED' && !body.note) throw badRequest('Give a reason when rejecting a check-out');
    const existing = await prisma.attendance.findUnique({ where: { id: req.params.id } });
    if (!existing) throw notFound('Attendance record');
    if (!existing.checkOutAt) throw conflict('This person has not checked out yet', 'NOT_CHECKED_OUT');
    const record = await prisma.attendance.update({
      where: { id: existing.id },
      data: { checkOutReview: body.decision, checkOutNote: body.note, checkOutReviewedById: me(req).id, checkOutReviewedAt: new Date() },
    });
    await audit(me(req).id, `CHECK_OUT_${body.decision}`, 'Attendance', record.id, `${body.decision === 'APPROVED' ? 'Approved' : 'Rejected'} a check-out photo${body.note ? `: ${body.note}` : ''}`);
    if (body.decision === 'REJECTED') {
      void notify([record.userId], {
        type: 'CHECKOUT_REJECTED',
        title: 'Check-out not accepted',
        body: body.note ?? 'Your supervisor did not accept your check-out photo.',
        data: { attendanceId: record.id },
      });
    }
    res.json({ record });
  }),
);
