import test from 'node:test';
import assert from 'node:assert/strict';
import { cmdArgument, sfCommand } from '../build/export.mjs';

const ENV = { PATH: 'C:\Windows', ComSpec: 'C:\Windows\System32\cmd.exe' };

test('a percent encoded address passes, because its pieces name no variable', () => {
  const address = '/services/apexrest/site/export?call=getCards&params=%7B%22limit%22%3A5%7D';
  assert.equal(cmdArgument(address, ENV), address);
});

test('an argument with a quote is refused', () => {
  assert.throws(() => cmdArgument('a" & whoami & "', ENV), /quote or a control character/);
});

test('an argument with a line break is refused', () => {
  assert.throws(() => cmdArgument('first\nsecond', ENV), /quote or a control character/);
  assert.throws(() => cmdArgument('first\rsecond', ENV), /quote or a control character/);
});

test('an argument cmd would expand is refused, in any letter case and with a modifier', () => {
  assert.throws(() => cmdArgument('/x?y=%PATH%', ENV), /would expand/);
  assert.throws(() => cmdArgument('/x?y=%comspec%', ENV), /would expand/);
  assert.throws(() => cmdArgument('/x?y=%PATH:~0,3%', ENV), /would expand/);
});

test('a lone percent sign and an unknown name pass', () => {
  assert.equal(cmdArgument('100%', ENV), '100%');
  assert.equal(cmdArgument('%NOT_SET_HERE%', ENV), '%NOT_SET_HERE%');
});

test('on Windows the command is one checked, quoted string run through the shell', () => {
  const command = sfCommand(['org', 'display', '--target-org', 'my org'], { encoding: 'utf8' }, 'win32');
  assert.equal(command.file, 'sf "org" "display" "--target-org" "my org"');
  assert.deepEqual(command.args, []);
  assert.equal(command.options.shell, true);
  assert.throws(() => sfCommand(['api', 'request', 'rest', '/x" & calc & "'], {}, 'win32'), /quote/);
});

test('elsewhere the arguments go to sf as they are, with no shell', () => {
  const command = sfCommand(['org', 'display', '--json'], { encoding: 'utf8' }, 'linux');
  assert.equal(command.file, 'sf');
  assert.deepEqual(command.args, ['org', 'display', '--json']);
  assert.equal(command.options.shell, undefined);
});
