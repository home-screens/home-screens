import { describe, it, expect } from 'vitest';
import { MAX_STEP_SEC, MIN_STEP_SEC, readTimerLength } from '../timer-logic';

describe('readTimerLength', () => {
  it('adds the two boxes, an empty one counting as 0', () => {
    expect(readTimerLength('2', '30')).toEqual({ seconds: 150 });
    expect(readTimerLength('', '30')).toEqual({ seconds: 30 });
    expect(readTimerLength('5', '')).toEqual({ seconds: 300 });
  });

  it('takes a length however it was typed', () => {
    expect(readTimerLength('', '90')).toEqual({ seconds: 90 });
    expect(readTimerLength('', '60')).toEqual({ seconds: 60 });
    expect(readTimerLength('2', '75')).toEqual({ seconds: 195 });
    expect(readTimerLength('', '14400')).toEqual({ seconds: 14_400 });
    expect(readTimerLength('1.5', '')).toEqual({ seconds: 90 });
  });

  it('says what is wrong with a length it cannot take', () => {
    expect(readTimerLength('', '')).toEqual({ problem: 'empty' });
    expect(readTimerLength('0', '0')).toEqual({ problem: 'tooShort' });
    expect(readTimerLength('', String(MIN_STEP_SEC - 1))).toEqual({ problem: 'tooShort' });
    expect(readTimerLength('', String(MIN_STEP_SEC))).toEqual({ seconds: MIN_STEP_SEC });
    expect(readTimerLength('-1', '90')).toEqual({ problem: 'tooShort' });
    expect(readTimerLength(String(MAX_STEP_SEC / 60), '0')).toEqual({ seconds: MAX_STEP_SEC });
    expect(readTimerLength(String(MAX_STEP_SEC / 60), '1')).toEqual({ problem: 'tooLong' });
    expect(readTimerLength('300', '')).toEqual({ problem: 'tooLong' });
  });
});
