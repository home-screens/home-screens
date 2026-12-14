// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { steppedWallBrightness, wallKeyAction } from '../wall-keys';

describe('wallKeyAction', () => {
  it.each([
    ['ArrowRight', 'next-screen'],
    ['PageDown', 'next-screen'],
    ['ArrowLeft', 'prev-screen'],
    ['PageUp', 'prev-screen'],
    ['ArrowUp', 'brightness-up'],
    ['+', 'brightness-up'],
    ['=', 'brightness-up'],
    ['BrightnessUp', 'brightness-up'],
    ['ArrowDown', 'brightness-down'],
    ['-', 'brightness-down'],
    ['BrightnessDown', 'brightness-down'],
    ['s', 'sleep'],
    ['S', 'sleep'],
    ['Escape', 'back'],
    ['BrowserBack', 'back'],
  ])('%s asks for %s', (key, action) => {
    expect(wallKeyAction({ key })).toBe(action);
  });

  it('leaves other keys alone, including names every object has', () => {
    expect(wallKeyAction({ key: 'a' })).toBeNull();
    expect(wallKeyAction({ key: 'Enter' })).toBeNull();
    expect(wallKeyAction({ key: 'toString' })).toBeNull();
    expect(wallKeyAction({ key: 'constructor' })).toBeNull();
  });

  it('leaves the browser its own shortcuts', () => {
    expect(wallKeyAction({ key: 'ArrowLeft', altKey: true })).toBeNull();
    expect(wallKeyAction({ key: 's', ctrlKey: true })).toBeNull();
    expect(wallKeyAction({ key: '-', metaKey: true })).toBeNull();
  });

  it('leaves a key typed into a field to the field', () => {
    for (const html of ['<input type="text">', '<input type="range">', '<textarea></textarea>', '<select></select>', '<div contenteditable="true"><span></span></div>']) {
      document.body.innerHTML = html;
      const target = document.body.querySelector('span') ?? document.body.firstElementChild;
      expect(wallKeyAction({ key: 'ArrowRight', target })).toBeNull();
      expect(wallKeyAction({ key: 's', target })).toBeNull();
    }
    document.body.innerHTML = '<button></button>';
    expect(wallKeyAction({ key: 'ArrowRight', target: document.body.firstElementChild })).toBe('next-screen');
  });

  it('lets a held key repeat for brightness only', () => {
    expect(wallKeyAction({ key: 'ArrowUp', repeat: true })).toBe('brightness-up');
    expect(wallKeyAction({ key: 'ArrowDown', repeat: true })).toBe('brightness-down');
    expect(wallKeyAction({ key: 'ArrowRight', repeat: true })).toBeNull();
    expect(wallKeyAction({ key: 's', repeat: true })).toBeNull();
    expect(wallKeyAction({ key: 'BrowserBack', repeat: true })).toBeNull();
  });
});

describe('steppedWallBrightness', () => {
  it('moves by ten and stops at full and at the floor', () => {
    expect(steppedWallBrightness(100, 'brightness-down')).toBe(90);
    expect(steppedWallBrightness(100, 'brightness-up')).toBe(100);
    expect(steppedWallBrightness(90, 'brightness-up')).toBe(100);
    expect(steppedWallBrightness(10, 'brightness-down')).toBe(10);
    expect(steppedWallBrightness(3, 'brightness-down')).toBe(10);
  });

  it('lands on the tens from a level set elsewhere', () => {
    expect(steppedWallBrightness(35, 'brightness-up')).toBe(40);
    expect(steppedWallBrightness(35, 'brightness-down')).toBe(30);
  });
});
