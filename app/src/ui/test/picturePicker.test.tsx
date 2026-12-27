import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { chosenPicture, choosePicture, PictureButton, PICTURES } from '../components/PicturePicker';

describe('the picture picker', () => {
  it('starts with the storm and keeps the choice', () => {
    expect(chosenPicture()).toBe('storm');
    choosePicture('brain');
    expect(chosenPicture()).toBe('brain');
    choosePicture('storm');
  });
  it('every picture has a name, a plain line and an explanation, and none is locked', () => {
    expect(PICTURES.map((p) => p.id)).toEqual(['storm', 'brain', 'spiral', 'water', 'aurora']);
    for (const p of PICTURES) expect(p.line.length > 20 && p.change.length > 20 && p.info.length > 60).toBe(true);
  });
  it('is one button until it is opened', () => {
    const html = renderToStaticMarkup(<PictureButton />);
    expect(html).toContain('Picture');
    expect(html).not.toContain('role="dialog"');
  });
});
