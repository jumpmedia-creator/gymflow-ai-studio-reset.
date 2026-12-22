import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { GymSupportSection } from './GymSupportSection.tsx';
import { SuperAdminSupportSection } from '../platform/SuperAdminSupportSection.tsx';

describe('Help & Support Components — Payload Serialization & Rendering', () => {
  it('renders GymSupportSection header and New Support Ticket action cleanly', () => {
    const html = renderToStaticMarkup(
      <GymSupportSection
        gymId="gym-meridian"
        gymName="GymRox"
        ownerName="Wazid"
      />
    );
    assert.ok(html.includes('Help &amp; Support'));
    assert.ok(html.includes('GymRox'));
    assert.ok(html.includes('New Support Ticket'));
  });

  it('renders SuperAdminSupportSection cleanly', () => {
    const html = renderToStaticMarkup(<SuperAdminSupportSection />);
    assert.ok(html.includes('Support Ticket Queue'));
  });

  it('never double-stringifies request bodies when calling apiFetch in GymSupportSection or SuperAdminSupportSection', () => {
    const gymSupportSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/gym/GymSupportSection.tsx'),
      'utf8'
    );
    const adminSupportSource = fs.readFileSync(
      path.resolve(
        process.cwd(),
        'src/components/platform/SuperAdminSupportSection.tsx'
      ),
      'utf8'
    );

    assert.equal(
      /body\s*:\s*JSON\.stringify\s*\(/.test(gymSupportSource),
      false,
      'GymSupportSection must pass plain objects to apiFetch (apiFetch handles JSON.stringify)'
    );
    assert.equal(
      /body\s*:\s*JSON\.stringify\s*\(/.test(adminSupportSource),
      false,
      'SuperAdminSupportSection must pass plain objects to apiFetch (apiFetch handles JSON.stringify)'
    );
  });
});
