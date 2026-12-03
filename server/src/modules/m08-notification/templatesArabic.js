// M8 emails in Arabic (KAN-116), for customers whose language is 'ar'. Same names and arguments as templates.js, which
// chooses between the two. Every value from the database is escaped in the HTML.
const env = require('../../config/env');
const agency = require('../../config/agency');
const { escapeHtml: esc, formatUsd, formatLongDate } = require('../../lib/format');

const LOCALE = 'ar-LB';
const usd = (v) => formatUsd(v, LOCALE);
const date = (v) => formatLongDate(v, LOCALE);
const METHOD = { CARD: 'إلى البطاقة المستخدمة في الدفع', CASH: 'نقداً في الوكالة', BANK_TRANSFER: 'بتحويل مصرفي' };
const PAID_BY = { CARD: 'بالبطاقة', CASH: 'نقداً', BANK_TRANSFER: 'بتحويل مصرفي' };
const DOCUMENT = { 'E-ticket': 'تذكرة إلكترونية', 'Hotel voucher': 'قسيمة فندق', 'Transfer voucher': 'قسيمة نقل', 'Other document': 'مستند آخر' };

const bookingUrl = (b) => `${env.CLIENT_URL}/bookings/${b.reference}`;
const trip = (d) => `${d.package.title}، من ${date(d.departureDate)} إلى ${date(d.returnDate)}`;

// body: HTML parts already escaped; lines: the same content as plain text.
function message(customer, subject, lines, { button, after = [] } = {}) {
  const foot = `${agency.name}، ${agency.phone}، ${agency.email}`;
  const html = [
    '<div dir="rtl" lang="ar">',
    `<p>مرحباً ${esc(customer.fullName)}،</p>`,
    ...lines.map((l) => `<p>${esc(l).replace(/\n/g, '<br>')}</p>`),
    button ? `<p><a href="${button.url}">${esc(button.label)}</a></p>` : '',
    `<p>${esc(agency.name)}<br>${esc(agency.phone)} · ${esc(agency.email)}</p>`,
    ...after.map((a) => `<p style="font-size:12px;color:#666">${esc(a.text)} <a href="${a.url}">${esc(a.label)}</a></p>`),
    '</div>',
  ].join('');
  const text = [`مرحباً ${customer.fullName}،`, ...lines, button ? `${button.label}: ${button.url}` : '', foot, ...after.map((a) => `${a.text} ${a.label}: ${a.url}`)]
    .filter(Boolean)
    .join('\n\n');
  return { subject, html, text };
}
const aboutBooking = (b, subject, lines) => message(b.customer, subject, lines, { button: { label: `افتح الحجز ${b.reference}`, url: bookingUrl(b) } });

module.exports = {
  confirmed: (b, { attached }) =>
    aboutBooking(b, `تم تأكيد حجز بيوند بوردرز ${b.reference}`, [
      `تم تأكيد حجزك ${b.reference}: ${trip(b.departure)}.`,
      `المسافرون: ${b.travelers.map((t) => t.fullName).join('، ')}. المبلغ الإجمالي: ${usd(b.totalPrice)}.`,
      attached ? 'الفاتورة وخطة الرحلة مرفقتان.' : 'الفاتورة وخطة الرحلة متاحتان في صفحة الحجز.',
    ]),

  receipt: (b, p) =>
    aboutBooking(b, `إيصال دفع للحجز ${b.reference}`, [
      `استلمنا ${usd(p.amount)} ${PAID_BY[p.method] ?? ''} بتاريخ ${date(new Date(p.paidOn).toISOString())} للحجز ${b.reference}.`,
      `${p.method === 'CARD' ? 'رقم العملية' : 'رقم الإيصال'}: ${p.transactionId ?? p.receiptNo ?? '-'}.`,
    ]),

  cancelled: (b, { refundAmount, method, byAgency = false }) =>
    aboutBooking(b, `أُلغي حجزك ${b.reference}`, [
      byAgency
        ? `نأسف: اضطررنا إلى إلغاء هذه المغادرة (${trip(b.departure)})${b.cancelReason ? `، والسبب: ${b.cancelReason}` : ''}، لذلك أُلغي حجزك ${b.reference}. يُعاد إليك كل ما دفعته.`
        : `أُلغي حجزك ${b.reference} (${trip(b.departure)}).${b.cancelReason ? ` السبب: ${b.cancelReason}.` : ''}`,
      Number(refundAmount) > 0
        ? `ستسترد ${usd(refundAmount)} ${METHOD[method] ?? 'بالطريقة نفسها التي دفعت بها'}. سنراسلك مجدداً عند إتمام الاسترداد.`
        : byAgency
          ? 'لم يُدفع شيء بعد، فلا يوجد ما يُسترد.'
          : 'بحسب سياسة الإلغاء لا يوجد مبلغ مسترد لهذا الحجز.',
    ]),

  refunded: (b, refund) =>
    aboutBooking(b, `تم استرداد ${usd(refund.amount)}`, [`تمت إعادة ${usd(refund.amount)} للحجز ${b.reference}${METHOD[refund.method] ? ` ${METHOD[refund.method]}` : ''}.`]),

  documentAttached: (b, { typeLabel }) =>
    aboutBooking(b, `مستندات سفر جديدة للحجز ${b.reference}`, [
      `أُضيف مستند جديد (${DOCUMENT[typeLabel] ?? typeLabel}) إلى حجزك ${b.reference} (${trip(b.departure)}).`,
      'سجّل الدخول وافتح حجزك لتنزيله.',
    ]),

  reminder: (b) =>
    aboutBooking(b, `رحلتك إلى ${b.departure.package.destination.name} بعد 3 أيام`, [
      `تنطلق رحلة ${b.departure.package.title} في ${date(b.departure.departureDate)}.`,
      'تجد برنامج الرحلة ومستندات السفر في صفحة حجزك. نتمنى لك رحلة رائعة!',
    ]),

  reviewRequest: (b, { reminder = false } = {}) => {
    const where = b.departure.package.destination.name;
    const base = message(b.customer, reminder ? `تذكير سريع: كيف كانت رحلتك إلى ${where}؟` : `كيف كانت رحلتك إلى ${where}؟`, [
      reminder
        ? `سألناك قبل أسبوع عن رحلتك إلى ${where}. إن كان لديك دقيقة، فتقييمك يساعد المسافرين الآخرين على الاختيار.`
        : `أهلاً بعودتك! نرجو أن تكون قد استمتعت برحلة ${b.departure.package.title}. كيف كانت؟ انقر على نجمة لتقييمها.`,
    ]);
    const stars = [1, 2, 3, 4, 5].map((n) => ({ n, url: `${bookingUrl(b)}?rate=${n}#review` }));
    return {
      ...base,
      html: base.html.replace('</div>', `<p>${stars.map((s) => `<a href="${s.url}">${s.n} ★</a>`).join(' · ')}</p></div>`),
      text: `${base.text}\n\n${stars.map((s) => `${s.n} ★  ${s.url}`).join('\n')}`,
    };
  },

  reviewReplied: (b, { reply }) =>
    message(b.customer, `ردّت بيوند بوردرز على تقييمك لرحلة ${b.departure.package.title}`, [`شكراً لتقييمك رحلة ${b.departure.package.title}. هذا ردّنا:`, reply], {
      button: { label: 'اقرأه في صفحة الرحلة', url: `${env.CLIENT_URL}/packages/${b.departure.package.id}` },
    }),

  waitlistOffer: ({ customer, departure, travelers, offerExpiresAt }) => {
    const until = new Date(offerExpiresAt).toLocaleString(LOCALE, { timeZone: env.TIME_ZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return message(
      customer,
      `توفّرت أماكن لك: ${departure.package.title}`,
      [
        `خبر سار: توفّرت أماكن (العدد: ${travelers}) في ${trip(departure)}، ونحجزها لك حتى ${until}.`,
        'احجز قبل ذلك للاحتفاظ بها؛ بعده تنتقل إلى التالي في قائمة الانتظار.',
      ],
      { button: { label: 'احجز أماكنك', url: `${env.CLIENT_URL}/book/${departure.id}?travelers=${travelers}` } },
    );
  },

  passportExpiring: ({ customer, traveler }) =>
    message(
      customer,
      `ينتهي جواز سفر ${traveler.fullName} في ${date(traveler.passportExpiry)}`,
      [
        `ينتهي الجواز المحفوظ باسم ${traveler.fullName} (المنتهي رقمه بـ ${traveler.passportLast3}) في ${date(traveler.passportExpiry)}.`,
        'تشترط دول كثيرة أن يكون الجواز صالحاً لستة أشهر بعد الوصول. إن جدّدته فحدّث بيانات المسافر المحفوظ ليأخذ حجزك القادم البيانات الجديدة.',
      ],
      { button: { label: 'تحديث المسافرين المحفوظين', url: `${env.CLIENT_URL}/profile#saved-travelers` } },
    ),

  savedTripAlert: ({ customer, trip: saved, oldPrice = null, newPrice = null, newDates = [], stopUrl }) => {
    const shown = newDates.slice(0, 5).map((d) => date(d));
    const more = newDates.length - shown.length;
    return message(
      customer,
      newPrice ? `انخفض السعر: ${saved.title} الآن بـ ${usd(newPrice)} للشخص` : `مواعيد جديدة لرحلة ${saved.title}`,
      [
        `خبر سار عن رحلة ${saved.title} التي حفظتها.`,
        newPrice && `انخفض السعر للشخص من ${usd(oldPrice)} إلى ${usd(newPrice)}.`,
        newDates.length > 0 && `أُضيفت مغادرات جديدة: ${shown.join('؛ ')}${more > 0 ? ` و${more} غيرها` : ''}.`,
        'قد تتغيّر الأسعار والأماكن، فراجع صفحة الرحلة قبل الحجز.',
      ].filter(Boolean),
      {
        button: { label: 'شاهد الرحلة', url: `${env.CLIENT_URL}/packages/${saved.id}` },
        after: [{ text: 'تصلك هذه الرسالة لأنك فعّلت تنبيهات هذه الرحلة المحفوظة. نرسل رسالة واحدة في الأسبوع على الأكثر.', label: 'إيقاف تنبيهات هذه الرحلة', url: stopUrl }],
      },
    );
  },
};
