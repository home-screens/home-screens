/**
 * A certificate signing request for one address, made from a key that stays
 * on the hub. Node can sign but cannot write one of these, and it is a small
 * fixed shape (PKCS #10, RFC 2986): the address, the public half of the key,
 * and a signature over both. Pure apart from the signing.
 */

import { createPublicKey, sign, type KeyObject } from 'node:crypto';

const SEQUENCE = 0x30;
const SET = 0x31;
const OCTETS = 0x04;
const BITS = 0x03;

function der(tag: number, ...parts: Uint8Array[]): Buffer {
  const body = Buffer.concat(parts);
  if (body.length < 0x80) return Buffer.concat([Buffer.from([tag, body.length]), body]);
  const size = body.length < 0x100 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 0xff];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
}

const oid = (hex: string) => der(0x06, Buffer.from(hex, 'hex'));
const EXTENSION_REQUEST = oid('2a864886f70d01090e');
const SUBJECT_ALT_NAME = oid('551d11');
const ECDSA_WITH_SHA256 = oid('2a8648ce3d040302');

/** The request for `host`, in DER. `key` is a P-256 private key. */
export function signingRequest(host: string, key: KeyObject): Buffer {
  const names = der(SEQUENCE, der(0x82, Buffer.from(host, 'ascii')));
  const extension = der(SEQUENCE, SUBJECT_ALT_NAME, der(OCTETS, names));
  const asked = der(0xa0, der(SEQUENCE, EXTENSION_REQUEST, der(SET, der(SEQUENCE, extension))));
  const said = der(
    SEQUENCE,
    der(0x02, Buffer.from([0])),
    // No name of its own: an issuer goes by the address in the extension.
    der(SEQUENCE),
    createPublicKey(key).export({ type: 'spki', format: 'der' }),
    asked,
  );
  return der(SEQUENCE, said, der(SEQUENCE, ECDSA_WITH_SHA256), der(BITS, Buffer.from([0]), sign('sha256', said, key)));
}
