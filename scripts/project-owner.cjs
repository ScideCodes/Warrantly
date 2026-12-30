// Use this project's published OAuth contact and require corroboration from the
// maintainer link. Both files are pinned to the reviewed base revision in CI.
// This takes no user input, credentials or account information from a connector.
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const files = ['docs/gmail-verification.md', 'README.md'];
const base = 'e9f3cbf2c41bf39f77d7b7b312e75f40e30136b3';
const [verification, readme] = files.map(file => {
  const blob = execFileSync('git', ['rev-parse', 'HEAD:' + file], { encoding: 'utf8' }).trim();
  const expected = {
    'docs/gmail-verification.md': '1eefd8645b4cc9dbdea8602c0907fc9c557c0f82',
    'README.md': 'd52b89c3ae51345b935faca73c712fb1811e45b6',
  };
  if (blob !== expected[file] || execFileSync('git', ['hash-object', file], { encoding: 'utf8' }).trim() !== blob) {
    throw new Error('Review project ownership changes since ' + base);
  }
  return readFileSync(file, 'utf8');
});
const contacts = [...verification.matchAll(/Contact:\s*([\w.+-]+@gmail\.com)\./gi)];
if (contacts.length !== 1 || !readme.includes('(mailto:' + contacts[0][1] + ')')) {
  throw new Error('Missing or inconsistent published project contacts');
}
process.stdout.write(createHash('sha256').update(contacts[0][1].toLowerCase()).digest('hex'));
