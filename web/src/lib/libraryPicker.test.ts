import { describe, expect, it } from 'vitest';
import {
  PICKER_PAGE, isPicked, pickerEmptyText, pickerHint, pickerMoreHidden, pickerNoun, pickerOkText, pickerOptions, pickerQuery, pickerTabLabel, pickerUnit, togglePick,
} from './libraryPicker';

describe('pickerOptions', () => {
  it('fills in the defaults', () => {
    expect(pickerOptions(undefined)).toEqual({ kind: 'image', room: 1, sections: ['uploads'] });
    expect(pickerOptions({})).toEqual({ kind: 'image', room: 1, sections: ['uploads'] });
  });
  it('keeps the room at 1 or more and the sections the panel has', () => {
    expect(pickerOptions({ room: 0 }).room).toBe(1);
    expect(pickerOptions({ room: -3 }).room).toBe(1);
    expect(pickerOptions({ room: 5 }).room).toBe(5);
    expect(pickerOptions({ sections: ['generated', 'x', 'uploads'] }).sections).toEqual(['generated', 'uploads']);
    expect(pickerOptions({ sections: ['x'] }).sections).toEqual(['uploads']);
    expect(pickerOptions({ sections: [] }).sections).toEqual(['uploads']);
  });
});

describe('words', () => {
  it('names the noun and the unit by kind', () => {
    expect(pickerNoun('image')).toBe('图片');
    expect(pickerNoun('audio')).toBe('声音');
    expect(pickerNoun('text')).toBe('文件');
    expect(pickerUnit('image')).toBe('张');
    expect(pickerUnit('audio')).toBe('段');
    expect(pickerUnit('video')).toBe('个');
  });
  it('says what a click does', () => {
    expect(pickerHint('image', 1)).toBe('点一下选中这张图。');
    expect(pickerHint('audio', 1)).toBe('点一下选中这段声音。');
    expect(pickerHint('video', 1)).toBe('点一下选中这个文件。');
    expect(pickerHint('image', 3)).toBe('点一下选中，最多再选 3 张。');
    expect(pickerHint('audio', 2)).toBe('点一下选中，最多再选 2 段。');
  });
  it('labels the tabs and the submit button', () => {
    expect(pickerTabLabel('uploads')).toBe('上传的');
    expect(pickerTabLabel('generated')).toBe('生成的');
    expect(pickerOkText('image', 0)).toBe('用这几张');
    expect(pickerOkText('image', 2)).toBe('用这 2 张');
    expect(pickerOkText('audio', 1)).toBe('用这 1 段');
  });
  it('says what an empty section lacks', () => {
    expect(pickerEmptyText('uploads', 'image')).toBe('还没有上传过图片：在「素材库」的「上传的」里上传。');
    expect(pickerEmptyText('generated', 'audio')).toBe('还没有生成过声音。');
    expect(pickerEmptyText('generated', 'other')).toBe('还没有生成过文件。');
  });
});

describe('the request', () => {
  it('asks 40 at a time from an offset', () => {
    expect(PICKER_PAGE).toBe(40);
    expect(pickerQuery('uploads', 'image', 0)).toBe('/api/library?section=uploads&kind=image&offset=0&limit=40');
    expect(pickerQuery('generated', 'au dio', 80)).toBe('/api/library?section=generated&kind=au%20dio&offset=80&limit=40');
  });
  it('hides 加载更多 when all are loaded or the answer was empty', () => {
    expect(pickerMoreHidden(40, 100, 40)).toBe(false);
    expect(pickerMoreHidden(100, 100, 20)).toBe(true);
    expect(pickerMoreHidden(40, 100, 0)).toBe(true);
    expect(pickerMoreHidden(0, 0, 0)).toBe(true);
  });
});

describe('togglePick', () => {
  const a = { path: 'a' };
  const b = { path: 'b' };
  const c = { path: 'c' };
  it('puts in up to the room, takes out, and does not mutate', () => {
    const none: { path: string }[] = [];
    const one = togglePick(none, a, 2);
    expect(one).toEqual([a]);
    expect(none).toEqual([]);
    const two = togglePick(one, b, 2);
    expect(two).toEqual([a, b]);
    expect(togglePick(two, c, 2)).toEqual([a, b]);
    expect(togglePick(two, a, 2)).toEqual([b]);
  });
  it('knows what is picked by path', () => {
    expect(isPicked([a, b], 'b')).toBe(true);
    expect(isPicked([a, b], 'c')).toBe(false);
  });
});
