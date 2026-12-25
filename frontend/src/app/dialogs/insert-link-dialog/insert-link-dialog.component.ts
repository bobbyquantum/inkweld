import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import { form, FormField, required, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

export interface InsertLinkDialogData {
  /** Pre-filled URL (used when editing an existing link) */
  existingHref?: string;
  /**
   * The selected text that will become the link text.
   * When provided, no text field is shown — the selection is used as-is.
   * When absent, a text field is shown so the user can type the link text.
   */
  selectedText?: string;
  /** Text of the link being edited, to start the text field with. */
  linkText?: string;
}

export interface InsertLinkDialogResult {
  /** The URL to link to. Empty string means "remove the link". */
  href: string;
  /** Whether the link should open in a new tab */
  openInNewTab: boolean;
  /**
   * Link text to insert at the cursor. Only present when there was no
   * pre-existing selection (i.e. the dialog showed a text field).
   */
  linkText?: string;
}

/** Safe protocol allow-list for link URLs */
const ALLOWED_PROTOCOLS = new Set(['http', 'https', 'mailto', 'tel']);

/** A web address typed without its protocol, e.g. `example.com/page` */
const BARE_DOMAIN = /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+(:\d+)?([/?#]\S*)?$/u;
/** An email address without `mailto:`; its domain is checked separately */
const BARE_EMAIL = /^[^\s@:/]+@([^\s@:/]+)$/;

/** The address as it will be linked: trimmed, with a missing protocol added. */
function normalizeHref(value: string | null | undefined): string {
  const href = (value ?? '').trim();
  if (BARE_DOMAIN.test(href)) return `https://${href}`;
  const emailDomain = BARE_EMAIL.exec(href)?.[1];
  if (emailDomain && BARE_DOMAIN.test(emailDomain)) return `mailto:${href}`;
  return href;
}

interface InsertLinkFormValue {
  linkText: string;
  href: string;
  openInNewTab: boolean;
}

@Component({
  selector: 'app-insert-link-dialog',
  templateUrl: './insert-link-dialog.component.html',
  styleUrls: ['./insert-link-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    FormField,
    MatDialogModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatIconModule,
    MatCheckboxModule,
    TranslocoModule,
  ],
})
export class InsertLinkDialogComponent {
  protected readonly data = inject<InsertLinkDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(
    MatDialogRef<InsertLinkDialogComponent, InsertLinkDialogResult>
  );
  private readonly transloco = inject(TranslocoService);

  /** True when editing an existing link (pre-filled URL) */
  protected readonly isEditing = !!this.data.existingHref;

  /**
   * True when the caller had text selected — in this mode we don't show the
   * link-text field because the selection itself becomes the link text.
   */
  protected readonly hasSelection = !!this.data.selectedText;

  readonly model = signal<InsertLinkFormValue>({
    linkText: this.data.linkText ?? '',
    href: this.data.existingHref ?? '',
    openInNewTab: true,
  });

  readonly form = form(this.model, schemaPath => {
    // Only required when there's no pre-existing selection
    if (!this.hasSelection) {
      required(schemaPath.linkText, {
        message: this.transloco.translate(
          'dialogs.insertLink.linkTextRequired'
        ),
      });
    }
    required(schemaPath.href, {
      message: this.transloco.translate('dialogs.insertLink.urlRequired'),
    });
    validate(schemaPath.href, ({ value }) => {
      const v = normalizeHref(value());
      if (!v) return null; // required handles empty

      // Allow root-relative paths (/foo) and same-page anchors (#section)
      const isRelative = /^\/(?!\/)/.test(v) || v.startsWith('#');
      if (isRelative) return null;

      // Require an explicit protocol from the allow-list
      const protocolMatch = /^([a-zA-Z][a-zA-Z\d+\-.]*):/u.exec(v);
      const protocol = protocolMatch?.[1]?.toLowerCase();
      const isAllowedProtocol = !!protocol && ALLOWED_PROTOCOLS.has(protocol);

      if (!isAllowedProtocol) {
        return {
          kind: 'invalidUrl',
          message: this.transloco.translate('dialogs.insertLink.urlInvalid'),
        };
      }

      // Validate the destination after the protocol:
      // - http/https require a non-empty hostname (e.g. https://example.com)
      // - mailto/tel require non-empty content after the colon
      const rest = v.slice(protocolMatch![0].length);
      if (protocol === 'http' || protocol === 'https') {
        // Require at least one non-empty host segment after //.
        if (!/^\/\/[^\s/]+/.test(rest)) {
          return {
            kind: 'invalidUrl',
            message: this.transloco.translate('dialogs.insertLink.urlInvalid'),
          };
        }
      } else if (!rest) {
        // mailto:/tel: — require non-empty content after the colon.
        return {
          kind: 'invalidUrl',
          message: this.transloco.translate(
            'dialogs.insertLink.destinationInvalid'
          ),
        };
      }

      return null;
    });
  });

  get hrefControl() {
    return this.form.href();
  }

  get linkTextControl() {
    return this.form.linkText();
  }

  onCancel(): void {
    this.dialogRef.close();
  }

  onConfirm(): void {
    if (this.form().valid()) {
      const href = normalizeHref(this.model().href);
      const linkText = this.hasSelection
        ? undefined
        : String(this.model().linkText ?? '').trim();

      this.dialogRef.close({
        href,
        openInNewTab: this.model().openInNewTab ?? true,
        linkText,
      });
    }
  }

  onRemoveLink(): void {
    this.dialogRef.close({ href: '', openInNewTab: false });
  }
}
