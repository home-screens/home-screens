import { describe, it, expect } from 'vitest';
import { addressDescribesAlert, readAlertRequest } from '../alert-request';

const query = (text = '') => new URLSearchParams(text);

// What UniFi Protect posts, from its help page for custom webhooks.
const PROTECT_BODY = {
  alarm: {
    name: 'Someone at the front door',
    sources: [],
    conditions: [{ condition: { type: 'is', source: 'motion' } }],
    triggers: [{ key: 'motion', device: '74ACB99F4E24' }],
  },
  timestamp: 1722526793954,
};

describe('readAlertRequest', () => {
  it('reads an alert written entirely in the address', () => {
    const result = readAlertRequest(
      query('title=Front+door&message=Someone+is+there&type=warning&duration=15000&icon=%F0%9F%9A%AA&dismissible=false&wake=true'),
      null,
    );
    expect(result).toEqual({
      ok: true,
      alert: {
        type: 'warning',
        title: 'Front door',
        message: 'Someone is there',
        duration: 15000,
        icon: '🚪',
        dismissible: false,
        wake: true,
      },
    });
  });

  it('lets a value in the body win over the same one in the address', () => {
    const result = readAlertRequest(query('title=From+the+address&type=warning'), {
      title: 'From the body',
      duration: 0,
    });
    expect(result).toMatchObject({
      ok: true,
      alert: { title: 'From the body', type: 'warning', duration: 0 },
    });
  });

  it('titles a UniFi Protect webhook with the name of its alarm', () => {
    expect(readAlertRequest(query(), PROTECT_BODY)).toMatchObject({
      ok: true,
      alert: { type: 'info', title: 'Someone at the front door', message: '' },
    });
  });

  it('keeps the address title over the alarm name, and takes the type from the address', () => {
    expect(readAlertRequest(query('title=Driveway&type=urgent'), PROTECT_BODY)).toMatchObject({
      ok: true,
      alert: { type: 'urgent', title: 'Driveway' },
    });
  });

  it('does not add the alarm name to an alert that has only a message', () => {
    expect(readAlertRequest(query('message=Look+outside'), PROTECT_BODY)).toMatchObject({
      ok: true,
      alert: { title: '', message: 'Look outside' },
    });
  });

  it('cuts words no wall could show, and still shows the alert', () => {
    const { alert } = readAlertRequest(query(), {
      title: 't'.repeat(9000), message: 'm'.repeat(9000), icon: 'i'.repeat(9000),
    }) as { alert: { title: string; message: string; icon: string } };
    expect([alert.title.length, alert.message.length, alert.icon.length]).toEqual([300, 4000, 200]);
  });

  it('refuses an alert with nothing to say', () => {
    for (const body of [null, {}, { type: 'urgent' }, { alarm: {} }, { alarm: { name: '  ' } }, { alarm: { name: 7 } }]) {
      expect(readAlertRequest(query('type=warning'), body), JSON.stringify(body)).toEqual({
        ok: false,
        error: 'title or message required',
      });
    }
  });

  it('refuses a body title or message that is not text', () => {
    expect(readAlertRequest(query('title=Fine'), { message: { text: 'no' } })).toEqual({
      ok: false,
      error: 'message must be text',
    });
  });

  it('falls back to info for a type it does not know, and drops values of the wrong kind', () => {
    const result = readAlertRequest(query('title=Hi&type=loud&duration=soon&dismissible=maybe&wake='), null);
    expect(result).toEqual({
      ok: true,
      alert: {
        type: 'info',
        title: 'Hi',
        message: '',
        duration: undefined,
        icon: undefined,
        dismissible: undefined,
        wake: undefined,
        image: undefined,
        seen: undefined,
      },
    });
  });
});

describe('what a camera alert carries', () => {
  const PICTURE = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  const alarm = (fields: Record<string, unknown>) => ({ alarm: { name: 'Front door', ...fields } });
  const read = (body: Record<string, unknown>, address = '') => {
    const result = readAlertRequest(query(address), body);
    if (!result.ok) throw new Error(result.error);
    return result.alert;
  };

  it('names what the camera saw, each kind once, and skips kinds it has no word for', () => {
    const alert = read(alarm({
      triggers: [{ key: 'person', device: 'A' }, { key: 'person', device: 'B' }, { key: 'vehicle' }, { key: 'line_crossed' }],
    }));
    expect(alert.message).toBe('');
    expect(alert.seen).toEqual(['person', 'vehicle']);
  });

  it('puts a recognised name or number plate under the title in place of the kind', () => {
    const alert = read(alarm({
      triggers: [{ key: 'face_known', value: 'Alex' }, { key: 'license_plate_known', value: 'ABC 123' }, { key: 'person' }],
    }));
    expect(alert.message).toBe('Alex, ABC 123');
    expect(alert.seen).toBeUndefined();
  });

  it("keeps the sender's own message over anything the camera says", () => {
    const alert = read(alarm({ triggers: [{ key: 'person', value: 'Alex' }] }), 'message=Look+outside&title=Driveway');
    expect(alert).toMatchObject({ title: 'Driveway', message: 'Look outside' });
    expect(alert.seen).toBeUndefined();
  });

  it('shows the picture Protect attaches, and one a sender puts in the body itself', () => {
    expect(read(alarm({ thumbnail: PICTURE })).image).toBe(PICTURE);
    expect(read({ title: 'Hi', image: PICTURE }).image).toBe(PICTURE);
  });

  it('drops a picture that is an address, another kind of file, or too large, and still shows the alert', () => {
    for (const image of [
      'https://example.com/cam.jpg',
      'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      'data:text/html;base64,PGI+',
      'data:image/jpeg;base64,not base64!',
      `data:image/jpeg;base64,${'A'.repeat(1024 * 1024)}`,
      42,
    ]) {
      const alert = read({ title: 'Hi', image });
      expect(alert.image, String(image).slice(0, 40)).toBeUndefined();
      expect(alert.title).toBe('Hi');
    }
  });

  it('reads nothing from triggers that are not shaped as expected', () => {
    for (const triggers of [null, 'person', [null, 'person', 7, { key: 7, value: {} }, { value: 'x'.repeat(61) }]]) {
      const alert = read(alarm({ triggers }));
      expect(alert).toMatchObject({ title: 'Front door', message: '' });
      expect(alert.seen).toBeUndefined();
    }
  });
});

describe('addressDescribesAlert', () => {
  it('is true only when the address carries a title or a message', () => {
    expect(addressDescribesAlert(query('title=Hi'))).toBe(true);
    expect(addressDescribesAlert(query('message=Hi'))).toBe(true);
    expect(addressDescribesAlert(query('type=urgent&display=kitchen'))).toBe(false);
    expect(addressDescribesAlert(query('title='))).toBe(false);
  });
});
