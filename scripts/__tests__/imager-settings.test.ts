import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * The image uses the name, time zone and login typed into Raspberry Pi Imager,
 * which arrive as cloud-init user data in one of two layouts. The script lives
 * inside the image build's final stage, so these tests lift it out and run it
 * against a made-up system, with the commands that change accounts and services
 * stood in on PATH. The fixtures follow Imager 1.9.6 (OptionsPopup.qml) and
 * 2.1.0 (customization_generator.cpp).
 */
const finalize = readFileSync(path.resolve(__dirname, '../../image-creation/scripts/99-finalize.sh'), 'utf8');
const script = /<< 'ISEOF'\n([\s\S]*?)\nISEOF\n/.exec(finalize)?.[1] ?? '';

const HASH = '$y$j9T$ab./CD12$Ef.gh/IJ34klMNop';
const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIabc sam@laptop';

let root: string;
const at = (name: string) => path.join(root, name);
const read = (name: string) => (existsSync(at(name)) ? readFileSync(at(name), 'utf8') : '');

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'hs-imager-'));
  for (const dir of ['boot/firmware', 'etc', 'bin', 'home/hs', 'opt/home-screens/current/data', 'usr/share/zoneinfo/Europe']) {
    mkdirSync(at(dir), { recursive: true });
  }
  writeFileSync(at('usr/share/zoneinfo/Europe/London'), 'zone');
  writeFileSync(at('etc/hostname'), 'home-screens\n');
  writeFileSync(at('etc/hosts'), '127.0.0.1\tlocalhost\n127.0.1.1\thome-screens\n');
  writeFileSync(at('opt/home-screens/current/data/config.json'), JSON.stringify({ version: 1, settings: { displayWidth: 1080 } }));
  writeFileSync(at('imager-settings.py'), script);
  for (const command of ['usermod', 'hostname', 'systemctl', 'chown', 'logger']) {
    writeFileSync(at(`bin/${command}`), `#!/bin/sh\necho "${command} $*" >> "${root}/commands"\n`, { mode: 0o755 });
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(userData?: string) {
  if (userData !== undefined) writeFileSync(at('boot/firmware/user-data'), userData);
  const result = spawnSync('python3', [at('imager-settings.py')], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${at('bin')}:${process.env.PATH}`, HS_IMAGER_ROOT: root },
  });
  expect(result.status, result.stderr).toBe(0);
  return {
    commands: read('commands').split('\n').filter((line) => line && !line.startsWith('logger')),
    journal: result.stdout,
    name: read('etc/hostname').trim(),
    hosts: read('etc/hosts'),
    left: read('boot/firmware/user-data'),
    timezone: JSON.parse(read('opt/home-screens/current/data/config.json')).settings.timezone,
  };
}

const NAME_2 = (name: string) => `hostname: "${name}"\nmanage_etc_hosts: true\npackages:\n- avahi-daemon\napt:\n  preserve_sources_list: true\n  conf: |\n    Acquire {\n      Check-Date "false";\n    };\n`;
const imager2 = (...parts: string[]) => `#cloud-config\nmanage_resolv_conf: false\n\n${parts.join('')}`;
const USER_2 = (rest: string) => `user:\n  name: "sam"\n  shell: /bin/bash\n${rest}  sudo: null\n`;
const PASSWORD_2 = USER_2(`  lock_passwd: false\n  passwd: "${HASH}"\n`);
const SSH_ON = '\nruncmd:\n  - [ systemctl, enable, --now, ssh ]\n';

describe('the name, time zone and login from Raspberry Pi Imager', () => {
  it('uses everything Imager 2 writes and leaves cloud-init only the rest', () => {
    const after = run(imager2(NAME_2('Kitchen'), 'timezone: "Europe/London"\n', 'keyboard:\n  model: pc105\n  layout: "gb"\n', PASSWORD_2));
    expect(after.name).toBe('kitchen');
    expect(after.hosts).toBe('127.0.0.1\tlocalhost\n127.0.1.1\tkitchen\n');
    expect(after.timezone).toBe('Europe/London');
    expect(readlinkSync(at('etc/localtime'))).toBe('/usr/share/zoneinfo/Europe/London');
    expect(after.commands).toEqual([
      'hostname kitchen', `usermod -p ${HASH} hs`, 'systemctl disable ssh.service', 'systemctl --no-block stop ssh.service',
    ]);
    expect(after.left).toContain('keyboard:\n  model: pc105\n  layout: "gb"\n');
    for (const gone of ['hostname', 'manage_etc_hosts', 'packages', 'timezone', 'user:', 'passwd', 'sam']) {
      expect(after.left).not.toContain(gone);
    }
    expect(after.journal).not.toContain(HASH);
  });

  it('uses everything Imager 1.9 writes', () => {
    const after = run(`#cloud-config\nhostname: kitchen\nmanage_etc_hosts: true\npackages:\n- avahi-daemon\napt:\n  conf: |\n    Acquire {\n      Check-Date "false";\n    };\n\nusers:\n- name: sam\n  groups: users,adm,sudo\n  shell: /bin/bash\n  lock_passwd: false\n  passwd: $5$salt$abc./123\n\nssh_pwauth: true\n\ntimezone: Europe/London\nkeyboard:\n  model: pc105\n  layout: "gb"\n`);
    expect(after.name).toBe('kitchen');
    expect(after.timezone).toBe('Europe/London');
    expect(after.commands).toEqual(['hostname kitchen', 'usermod -p $5$salt$abc./123 hs']);
    expect(after.left).not.toContain('users:');
  });

  it('keeps SSH on when it was asked for', () => {
    const after = run(imager2(PASSWORD_2, 'ssh_pwauth: true\n', SSH_ON));
    expect(after.commands).toEqual([`usermod -p ${HASH} hs`]);
    expect(after.left).toContain('runcmd:');
  });

  it('takes an SSH key, and with no password locks the one every image ships with', () => {
    const after = run(imager2(USER_2(`  lock_passwd: true\n  ssh_authorized_keys:\n    - "${KEY}"\n`), 'ssh_pwauth: false\n', SSH_ON));
    expect(read('home/hs/.ssh/authorized_keys')).toBe(`${KEY}\n`);
    expect(statSync(at('home/hs/.ssh/authorized_keys')).mode & 0o777).toBe(0o600);
    expect(after.commands).toEqual([`chown -R hs:hs ${at('home/hs/.ssh')}`, 'usermod -L hs']);
  });

  it('leaves the login and SSH alone when no login was typed', () => {
    const after = run(imager2(NAME_2('kitchen')));
    expect(after.commands).toEqual(['hostname kitchen']);
  });

  it('does nothing the second time, so a later rename in the editor holds', () => {
    run(imager2(NAME_2('kitchen'), 'timezone: "Europe/London"\n', PASSWORD_2));
    writeFileSync(at('etc/hostname'), 'hallway\n');
    rmSync(at('commands'));
    const after = run();
    expect(after.name).toBe('hallway');
    expect(after.commands).toEqual([]);
  });

  it.each([['no file', undefined], ['an empty file', ''], ['only the header', '#cloud-config\n']])('does nothing with %s', (_name, data) => {
    const after = run(data);
    expect(after.commands).toEqual([]);
    expect(after.name).toBe('home-screens');
    expect(after.left).toBe(data ?? '');
  });

  it('keeps the old name, and the line, when the name cannot be used', () => {
    const after = run(imager2('hostname: "a\\nruncmd:"\n'));
    expect(after.name).toBe('home-screens');
    expect(after.left).toContain('hostname:');
  });

  it('leaves a time zone somebody already chose', () => {
    writeFileSync(at('opt/home-screens/current/data/config.json'), JSON.stringify({ settings: { timezone: 'America/Chicago' } }));
    expect(run(imager2('timezone: "Europe/London"\n')).timezone).toBe('America/Chicago');
  });

  it('refuses a time zone outside the list', () => {
    const after = run(imager2('timezone: "../../etc/passwd"\n'));
    expect(after.timezone).toBeUndefined();
    expect(existsSync(at('etc/localtime'))).toBe(false);
  });

  it('keeps the login on the card when the account could not be changed', () => {
    writeFileSync(at('bin/usermod'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const after = run(imager2(PASSWORD_2));
    expect(after.left).toContain(HASH);
    expect(after.commands).toEqual([]);
  });

  it('still changes the password when the name could not be saved', () => {
    mkdirSync(at('etc/hostname.new'));
    const after = run(imager2(NAME_2('kitchen'), PASSWORD_2));
    expect(after.name).toBe('home-screens');
    expect(after.commands).toContain(`usermod -p ${HASH} hs`);
    expect(after.left).not.toContain(HASH);
    expect(after.left).toContain('hostname:');
  });

  it("keeps somebody's own packages", () => {
    expect(run('#cloud-config\npackages:\n- htop\n- avahi-daemon\n').left).toContain('- htop');
  });
});
