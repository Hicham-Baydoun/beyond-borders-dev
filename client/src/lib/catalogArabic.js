// Arabic display copy for known catalog text. Exact matches let staff edit the
// source catalog without showing an outdated translation or changing stored data.
const translations = new Map([
  ['Istanbul', 'إسطنبول'],
  ['Turkey', 'تركيا'],
  ['Istanbul City Break', 'عطلة في إسطنبول'],
  ['Istanbul City Break package.', 'باقة سفر لقضاء عطلة في إسطنبول.'],
  ['Antalya', 'أنطاليا'],
  ['Antalya Beach Holiday', 'عطلة شاطئية في أنطاليا'],
  ['Antalya Beach Holiday package.', 'باقة سفر لقضاء عطلة على شواطئ أنطاليا.'],
  ['Paris', 'باريس'],
  ['France', 'فرنسا'],
  ['Paris and Normandy', 'باريس ونورماندي'],
  ['Paris and Normandy package.', 'باقة سفر إلى باريس ونورماندي.'],
  ['Dubai', 'دبي'],
  ['United Arab Emirates', 'الإمارات العربية المتحدة'],
  ['Dubai Getaway', 'عطلة في دبي'],
  ['Dubai Getaway package.', 'باقة سفر لقضاء عطلة في دبي.'],
  ['Return flights', 'رحلات طيران ذهاباً وإياباً'],
  ['hotel', 'الإقامة في الفندق'],
  ['airport transfers', 'التنقل من وإلى المطار'],
  ['Travel insurance', 'تأمين السفر'],
  ['Airport transfer', 'النقل من أو إلى المطار'],
]);

export function localizeCatalogText(text, language) {
  return language === 'ar' ? translations.get(text) ?? text : text;
}
