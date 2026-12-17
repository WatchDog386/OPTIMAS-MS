import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma';

const STAFF_NO = 'FBI-TEC-CTRL-001';
const NAME = 'Control Technician';

async function main() {
  const password = process.env.CONTROL_TECHNICIAN_PASSWORD;
  if (!password) {
    throw new Error('Set CONTROL_TECHNICIAN_PASSWORD before running this command.');
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const existing = await prisma.user.findUnique({ where: { staffNo: STAFF_NO } });
  if (existing && (existing.name !== NAME || existing.role !== 'TECHNICIAN')) {
    throw new Error(`${STAFF_NO} is already assigned to a different account; no changes were made.`);
  }

  const user = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: {
          passwordHash,
          mustChangePassword: false,
          active: true,
          sessionVersion: { increment: 1 },
        },
      })
    : await prisma.user.create({
        data: {
          staffNo: STAFF_NO,
          name: NAME,
          role: 'TECHNICIAN',
          passwordHash,
          mustChangePassword: false,
        },
      });

  // Fingerprint sign-in is optional and device-specific. Keep this shared account password-only.
  const { count } = await prisma.passkey.deleteMany({ where: { userId: user.id } });
  console.log(`Control Technician ready: ${user.staffNo}${count ? `; removed ${count} registered fingerprint key(s)` : '; no fingerprint keys registered'}.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
