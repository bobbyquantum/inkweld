import { type ComponentType } from '@angular/cdk/portal';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  Injector,
  input,
  type OnDestroy,
  type OnInit,
} from '@angular/core';
import {
  MatDialog,
  type MatDialogConfig,
  type MatDialogRef,
} from '@angular/material/dialog';
import { moduleMetadata, type StoryObj } from '@storybook/angular-vite';

import { storyApp, type StoryAppOptions } from './story-app';

/** Opens a dialog as the app does, for as long as the story is shown. */
@Component({
  selector: 'app-story-dialog-host',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StoryDialogHostComponent implements OnInit, OnDestroy {
  private readonly dialog = inject(MatDialog);
  private readonly injector = inject(Injector);
  private dialogRef?: MatDialogRef<unknown>;

  readonly component = input.required<ComponentType<unknown>>();
  readonly config = input<MatDialogConfig<unknown>>({});

  ngOnInit(): void {
    this.dialogRef = this.dialog.open(this.component(), {
      injector: this.injector,
      enterAnimationDuration: 0,
      exitAnimationDuration: 0,
      ...this.config(),
    });
  }

  ngOnDestroy(): void {
    this.dialogRef?.close();
  }
}

/**
 * A story that shows `component` in a real Material dialog. Pass the same
 * `data` and size the app opens it with (see `DialogGatewayService`), so the
 * story shows the dialog as people see it. Pass `app` to set up the app behind
 * it, as in {@link storyApp}.
 */
export function dialogStory<T, D = unknown>(
  component: ComponentType<T>,
  config: MatDialogConfig<D> = {},
  app?: StoryAppOptions
): Pick<StoryObj, 'render' | 'decorators' | 'parameters'> {
  return {
    decorators: [
      moduleMetadata({ imports: [StoryDialogHostComponent] }),
      ...(app ? [storyApp(app)] : []),
    ],
    // Docs pages render every story inline, where dialogs would stack up.
    parameters: {
      layout: 'fullscreen',
      docs: { story: { inline: false, height: '640px' } },
    },
    render: () => ({
      props: { component, config },
      template: `<app-story-dialog-host [component]="component" [config]="config" />`,
    }),
  };
}
