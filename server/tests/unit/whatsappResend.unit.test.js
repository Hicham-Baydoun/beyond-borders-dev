const prisma = require('../../src/lib/prisma');
const repo = require('../../src/modules/m08-notification/repository');

test('WhatsApp resend skips rows already stopped by opt-out, including null errors', async () => {
  const updateMany = jest.spyOn(prisma.emailMessage, 'updateMany').mockResolvedValue({ count: 1 });
  try {
    await repo.requeueWhatsAppIfResendable('message-1', { status: 'WAITING' }, 'stopped by opt-out');
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: 'message-1',
        channel: 'WHATSAPP',
        status: 'FAILED',
        OR: [{ lastError: null }, { lastError: { not: 'stopped by opt-out' } }],
      },
      data: { status: 'WAITING' },
    });
  } finally {
    updateMany.mockRestore();
  }
});

