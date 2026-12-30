function normalized(value) {
  return value.replace(/<[^>]+>/g,'').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"')
    .replace(/&#(?:39|039|8217);/g,"'").replace(/[’‘]/g,"'").replace(/&nbsp;/g,' ')
    .normalize('NFC').replace(/\s+/g,' ').trim().toLowerCase();
}

function cardPath(html, title, year, cards, nameClass, yearClass) {
  const wanted = normalized(title);
  const field = cls => new RegExp('<span\\b[^>]*\\sclass=["\x27]' + cls +
    '["\x27][^>]*>([\\s\\S]*?)</span>', 'i');
  const nameField = field(nameClass), yearField = field(yearClass);
  let match, found;
  while ((match = cards.exec(html))) {
    const name = match[2].match(nameField), date = match[2].match(yearField);
    if (name && date && normalized(name[1]) === wanted && normalized(date[1]) === year) {
      if (found && found !== match[1]) return null;
      found = match[1];
    }
  }
  return found;
}
