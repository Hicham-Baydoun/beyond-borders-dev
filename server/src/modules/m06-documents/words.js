// KAN-116: the words of the built-in invoice and itinerary, in the customer's language. The English word is the key.
const { formatUsd, formatLongDate, formatShortDate } = require('../../lib/format');

const ARABIC = {
  Invoice: 'فاتورة',
  'Invoice number': 'رقم الفاتورة',
  'Booking reference': 'رقم الحجز',
  'Invoice date': 'تاريخ الفاتورة',
  Customer: 'العميل',
  Trip: 'الرحلة',
  to: 'إلى',
  Travelers: 'المسافرون',
  Adult: 'بالغ',
  Child: 'طفل',
  Infant: 'رضيع',
  'Child (2-11)': 'طفل (من 2 إلى 11)', // "2-11" after an Arabic word would read "11-2"
  'Infant (under 2)': 'رضيع (دون السنتين)',
  'Single room supplement': 'إضافة الغرفة المفردة',
  Description: 'البيان',
  Amount: 'المبلغ',
  Total: 'المجموع',
  Payments: 'الدفعات',
  Payment: 'دفعة',
  Refund: 'استرداد',
  Card: 'بطاقة',
  Cash: 'نقداً',
  'Bank transfer': 'تحويل مصرفي',
  'No payment recorded.': 'لا توجد دفعات مسجّلة.',
  'Total paid': 'مجموع المدفوع',
  Balance: 'الرصيد',
  'This booking was cancelled on': 'أُلغي هذا الحجز في',
  'Thank you for travelling with': 'شكراً لسفركم مع',
  Itinerary: 'برنامج الرحلة',
  Booking: 'الحجز',
  Extras: 'الإضافات',
  'Day by day': 'يوماً بيوم',
  Day: 'اليوم',
  'Departure to {place}, transfer to your hotel.': 'المغادرة إلى {place} والانتقال إلى الفندق.',
  'Check out and return flight home.': 'مغادرة الفندق ورحلة العودة.',
  'Your time in {place}, as described in the programme.': 'وقتكم في {place} بحسب البرنامج.',
  Included: 'يشمل السعر',
  'See the trip page.': 'راجع صفحة الرحلة.',
  'Your travel documents (e-tickets, vouchers) are on your booking page once the agency adds them.': 'تجد مستندات السفر (التذاكر والقسائم) في صفحة حجزك بعد أن تضيفها الوكالة.',
  Contact: 'للتواصل',
};

// language: the customer's ('ar' or anything else, which is English).
function wordsFor(language) {
  const arabic = language === 'ar';
  // Western digits, so references, dates and amounts read alike. Amounts stay "$650.00": the Arabic currency format
  // holds invisible direction marks and puts the sign after the number, which breaks inside a mixed line.
  const locale = arabic ? 'ar-LB-u-nu-latn' : 'en-US';
  return {
    direction: arabic ? 'rtl' : 'ltr',
    comma: arabic ? '، ' : ', ',
    times: arabic ? '×' : 'x', // a Latin letter would pull the count to the wrong side
    say: (text, vars = {}) => (arabic ? (ARABIC[text] ?? text) : text).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? ''),
    usd: (v) => formatUsd(v),
    longDate: (d) => formatLongDate(d, locale),
    shortDate: (d) => formatShortDate(d, locale),
  };
}

module.exports = { wordsFor, ARABIC };
