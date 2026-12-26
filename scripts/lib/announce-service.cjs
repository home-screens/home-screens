#!/usr/bin/env node
// The avahi service file that lets the phone app find this Home Screens on
// the home network by itself (`_home-screens._tcp`), for setup-system
// (lib/setup-system.sh). It says the port and the household's name for this
// Home Screens, and nothing else: the app asks GET /api/phone/hello at
// whatever it finds before it believes any of it.
//
// The name is the one the app is told with its key (hubName in
// src/lib/hub-name.ts): the main wall's name, or the computer's. That rule is
// TypeScript and this runs with no built app beside it, so the rule is copied
// here, and scripts/__tests__/announce-service.test.ts holds the two to the
// same answer. With no name on a wall the file says %h, which avahi fills in
// with the computer's name as it is at that moment.
//
// Usage: node announce-service.cjs <config.json> <port>   prints the file
//
// CommonJS on purpose: the Pi runs it as a plain file with no bundler or
// transpiler, and the test requires it as one.
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const fs = require('fs');

const SERVICE_TYPE = '_home-screens._tcp';
/** hubLabel's own limit (MAX_LABEL_LENGTH in src/lib/remote-access-view.ts). */
const MAX_LABEL_LENGTH = 40;
/** A name on the network is at most 63 bytes. */
const MAX_NAME_BYTES = 63;

/** The main wall's name as hubLabel cleans it, or '' when there is none. */
function wallName(config) {
  const displays = config && Array.isArray(config.displays) ? config.displays.filter(Boolean) : [];
  const main = displays.filter(function (d) { return d.id === 'main'; })[0] || displays[0];
  const name = main && typeof main.name === 'string' ? main.name : '';
  return name.replace(/[\p{Cc}\p{Cf}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH).trim();
}

/** Cut to what a name on the network may be, never in the middle of a letter. */
function fitted(name) {
  let out = '';
  for (const letter of name) {
    if (Buffer.byteLength(out + letter) > MAX_NAME_BYTES) break;
    out += letter;
  }
  return out.trim();
}

function xml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** The service file for a config.json object and a port, trailing newline included. */
function buildAnnounceService(config, port) {
  const number = Number(port);
  if (!Number.isInteger(number) || number < 1 || number > 65535) throw new Error('announce-service: not a port: ' + port);
  // A % in a wall's name would be read by avahi as the start of a wildcard, so only the computer's name is one.
  const name = fitted(wallName(config));
  const nameLine = name
    ? '  <name>' + xml(name) + '</name>'
    : '  <name replace-wildcards="yes">%h</name>';
  return [
    '<?xml version="1.0" standalone="no"?>',
    '<!DOCTYPE service-group SYSTEM "avahi-service.dtd">',
    '<!-- Written by Home Screens (upgrade.sh setup-system). Lets the phone app find this Home Screens at home. -->',
    '<service-group>',
    nameLine,
    '  <service>',
    '    <type>' + SERVICE_TYPE + '</type>',
    '    <port>' + number + '</port>',
    '  </service>',
    '</service-group>',
    '',
  ].join('\n');
}

module.exports = { buildAnnounceService, wallName, SERVICE_TYPE };

if (require.main === module) {
  let config = {};
  try {
    config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  } catch {
    // No config yet, or one that cannot be read: the computer's name will do.
  }
  process.stdout.write(buildAnnounceService(config, process.argv[3]));
}
