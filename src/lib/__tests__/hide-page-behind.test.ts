// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { hidePageBehind } from '../hide-page-behind';

afterEach(() => { document.body.innerHTML = ''; });

const page = (html: string) => { document.body.innerHTML = html; };
const at = (id: string) => document.getElementById(id)!;
const hidden = () => [...document.querySelectorAll('[aria-hidden="true"]')].map((one) => one.id);

describe('hidePageBehind', () => {
  it('hides what is beside the sheet all the way up, never what holds it, and shows it again', () => {
    page('<header id="top"></header><main id="page"><ul id="list"></ul><div id="frame"><i id="dimmed"></i><div id="sheet"></div></div></main>');
    const show = hidePageBehind(at('sheet'));
    expect(hidden()).toEqual(['top', 'list', 'dimmed']);
    show();
    expect(hidden()).toEqual([]);
  });

  it('keeps the messages readable, wherever they are in the page', () => {
    page('<div id="app"><div id="tab"></div><div id="message" data-over-sheets></div></div><div id="sheet"></div>');
    hidePageBehind(at('sheet'));
    expect(hidden()).toEqual(['tab']);
  });

  it('shows a part only when the last sheet over it is gone, in whichever order they close', () => {
    page('<div id="tab"></div><div id="first"></div><div id="second"></div>');
    const showFirst = hidePageBehind(at('first'));
    const showSecond = hidePageBehind(at('second'));
    showFirst();
    expect(hidden()).toEqual(['tab', 'first']);
    showSecond();
    expect(hidden()).toEqual([]);
  });

  it('can be read when it opens in a part an earlier sheet hid, which is hidden again after', () => {
    page('<div id="part"><p id="text"></p><div id="second"></div></div><div id="first"></div>');
    hidePageBehind(at('first'));
    const showSecond = hidePageBehind(at('second'));
    expect(hidden()).toEqual(['text', 'first']);
    showSecond();
    expect(hidden()).toEqual(['part']);
  });

  it('leaves alone what the page hides itself', () => {
    page('<div id="closed" aria-hidden="true"></div><div id="sheet"></div>');
    hidePageBehind(at('sheet'))();
    expect(hidden()).toEqual(['closed']);
  });
});
