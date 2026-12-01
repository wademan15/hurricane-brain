/** Child settings, the shared kit fixes and the one privacy sentence. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { getProgram, createProfile } from '../../training';
import { Field, Modal, Segmented } from '../components/kit';
import { PRIVACY, PRIVACY_SENTENCE } from '../copy';
import { CHILD_ENGINE_PARAMS, needsIaf, simpleViewOn } from '../session/child';
import { enginePrefs } from '../session/controller';

describe('child settings', () => {
  it('the child preset values live in one place and merge with the speed', () => {
    expect(CHILD_ENGINE_PARAMS).toEqual({ quality_sd_max_uv: 200 });
    expect(enginePrefs({ responseSpeed: 'quicker', harmonicsCount: false }, 'child')).toEqual({ quality_sd_max_uv: 200, 'heart.vagal_lo_hz': 0.24, 'heart.vagal_hi_hz': 1.04, integration_s: 15 });
    expect(enginePrefs({ responseSpeed: 'steady', harmonicsCount: false }, 'adult')).toEqual({});
    expect(enginePrefs({ responseSpeed: 'steady', harmonicsCount: false })).toEqual({});
  });

  it('there is no separate kid view, and no program is held back by age', () => {
    expect(simpleViewOn({ kidView: 'on' }, 'child')).toBe(false);
    expect(simpleViewOn({ kidView: 'auto' }, 'adult')).toBe(false);
    const profile = createProfile('p1', '2026-01-01T00:00:00.000Z', 1, {}, null);
    const alpha = getProgram('alpha_eyes_closed');
    expect(alpha).toBeTruthy();
    if (alpha) expect(needsIaf(alpha, 'child', profile)).toBe(false);
  });
});

describe('shared kit', () => {
  it('a group of buttons is not wrapped in a label, so tapping its hint cannot change a setting', () => {
    const html = renderToStaticMarkup(
      <Field label="Mains frequency" hint="A hint" group>
        <Segmented label="Mains" value="a" onChange={() => undefined} options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} />
      </Field>,
    );
    expect(html).not.toMatch(/<label/);
    expect(html).toMatch(/role="group"/);
    expect(html).toMatch(/aria-labelledby/);
    expect(renderToStaticMarkup(<Field label="Name"><input type="text" /></Field>)).toMatch(/<label/);
  });

  it('a dialog is a native modal dialog named by its heading', () => {
    const html = renderToStaticMarkup(<Modal title="Delete?" onClose={() => undefined} actions={<button type="button">Cancel</button>}><p>Sure</p></Modal>);
    expect(html).toMatch(/<dialog/);
    expect(html).toMatch(/aria-labelledby="([^"]+)"/);
    expect(html).toMatch(/<h2 id=/);
  });

  it('the privacy sentence is one accurate statement, first in the list, and names live stream out', () => {
    expect(PRIVACY[0]).toBe(PRIVACY_SENTENCE);
    expect(PRIVACY_SENTENCE).toMatch(/stays on this device unless you export it or turn on live stream out/);
    expect(PRIVACY_SENTENCE).toMatch(/only to the address you enter/);
    expect(PRIVACY.join(' ')).not.toMatch(/never sent anywhere|Nothing is sent anywhere/);
  });
});
