import { describe, expect, it } from 'vitest';
import { dropdownKey } from './dropdownKeys';

describe('dropdownKey', () => {
  it('an arrow opens a closed list, and does not move yet', () => {
    expect(dropdownKey('ArrowDown', false, 0, 3)).toEqual({ prevent: true, open: true });
    expect(dropdownKey('ArrowUp', false, 2, 3)).toEqual({ prevent: true, open: true });
  });
  it('arrows move through an open list and wrap round', () => {
    expect(dropdownKey('ArrowDown', true, 0, 3)).toEqual({ prevent: true, active: 1 });
    expect(dropdownKey('ArrowDown', true, 2, 3)).toEqual({ prevent: true, active: 0 });
    expect(dropdownKey('ArrowUp', true, 0, 3)).toEqual({ prevent: true, active: 2 });
    expect(dropdownKey('ArrowUp', true, 2, 3)).toEqual({ prevent: true, active: 1 });
  });
  it('an arrow in an empty list moves nowhere', () => {
    expect(dropdownKey('ArrowDown', true, 0, 0)).toEqual({ prevent: true });
  });
  it('Enter and Space open a closed list and take the highlighted entry of an open one', () => {
    for (const k of ['Enter', ' ']) {
      expect(dropdownKey(k, false, -1, 3)).toEqual({ prevent: true, open: true });
      expect(dropdownKey(k, true, 1, 3)).toEqual({ prevent: true, choose: 1 });
    }
  });
  it('Enter in an open list without an entry (none highlighted, or no entries) takes nothing', () => {
    expect(dropdownKey('Enter', true, -1, 3)).toEqual({ prevent: true, open: true });
    expect(dropdownKey('Enter', true, 0, 0)).toEqual({ prevent: true, open: true });
  });
  it('Escape closes an open list and leaves a closed one alone (a dialog may use it)', () => {
    expect(dropdownKey('Escape', true, 0, 3)).toEqual({ prevent: true, open: false });
    expect(dropdownKey('Escape', false, 0, 3)).toBeNull();
  });
  it('Tab closes the list and still moves the focus', () => {
    expect(dropdownKey('Tab', true, 0, 3)).toEqual({ prevent: false, open: false });
  });
  it('a letter is none of its keys', () => {
    expect(dropdownKey('a', true, 0, 3)).toBeNull();
    expect(dropdownKey('a', false, 0, 3)).toBeNull();
  });
});
