import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { WhatsAppAccountConfirmModal } from './WhatsAppAccountConfirmModal.tsx';

describe('WhatsAppAccountConfirmModal', () => {
  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      <WhatsAppAccountConfirmModal
        open={false}
        onCancel={() => {}}
        onContinue={() => {}}
      />
    );
    assert.equal(html, '');
  });

  it('renders the exact title, Mobile and PC/Laptop guidance, verification disclaimer, and Cancel / Continue to WhatsApp buttons', () => {
    const html = renderToStaticMarkup(
      <WhatsAppAccountConfirmModal
        open={true}
        recipientName="Aarav Mehta"
        recipientPhone="+919876543210"
        onCancel={() => {}}
        onContinue={() => {}}
      />
    );

    assert.ok(html.includes('data-testid="whatsapp-account-confirm-modal"'));
    assert.ok(html.includes('Confirm Your Gym WhatsApp Account'));
    assert.ok(
      html.includes(
        'Please make sure WhatsApp is signed in using your gym’s official WhatsApp number before continuing.'
      )
    );
    assert.ok(html.includes('On Mobile:'));
    assert.ok(
      html.includes('Make sure the WhatsApp app is registered with your gym’s official number.')
    );
    assert.ok(html.includes('On PC/Laptop:'));
    assert.ok(
      html.includes(
        'Make sure WhatsApp Web or WhatsApp Desktop is linked to your gym’s official WhatsApp account.'
      )
    );
    assert.ok(
      html.includes(
        'Messages will be opened using the WhatsApp account currently signed in on your device. GymFlow cannot automatically verify which WhatsApp number is logged in.'
      )
    );
    assert.ok(html.includes('Please verify your account before continuing.'));

    // Recipient context
    assert.ok(html.includes('Aarav Mehta'));
    assert.ok(html.includes('+919876543210'));

    // Required action buttons
    assert.ok(html.includes('data-testid="whatsapp-account-confirm-cancel"'));
    assert.ok(html.includes('>Cancel<'));
    assert.ok(html.includes('data-testid="whatsapp-account-confirm-continue"'));
    assert.ok(html.includes('Continue to WhatsApp'));
  });

  it('disables buttons and displays loading indicator while continuing to WhatsApp', () => {
    const html = renderToStaticMarkup(
      <WhatsAppAccountConfirmModal
        open={true}
        continuing={true}
        onCancel={() => {}}
        onContinue={() => {}}
      />
    );

    assert.ok(html.includes('Opening WhatsApp...'));
    assert.ok(html.includes('disabled=""'));
  });
});
