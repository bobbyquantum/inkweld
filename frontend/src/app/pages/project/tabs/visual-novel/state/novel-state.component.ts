import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import {
  coerceValue,
  type NovelVariable,
  toVariableName,
  VARIABLE_TYPES,
  type VariableType,
} from '@inkweld/visual-novel';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';

import { NovelDesignerStore } from '../novel-designer.store';

/** The variables of the story: what it remembers between chapters. */
@Component({
  selector: 'app-novel-state',
  imports: [MatIconModule, TranslocoModule],
  templateUrl: './novel-state.component.html',
  styleUrls: ['../novel-form.scss', './novel-state.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NovelStateComponent {
  protected readonly store = inject(NovelDesignerStore);
  private readonly dialogs = inject(DialogGatewayService);
  private readonly transloco = inject(TranslocoService);

  protected readonly types = VARIABLE_TYPES;
  protected readonly newLabel = signal('');
  protected readonly newType = signal<VariableType>('number');

  protected readonly variables = computed(() =>
    (this.store.config()?.variables ?? []).map(variable => ({
      ...variable,
      title: variable.label || variable.name,
      uses: this.store.uses().get(variable.name) ?? 0,
    }))
  );

  protected readonly newName = computed(() => toVariableName(this.newLabel()));
  protected readonly isTaken = computed(() =>
    this.variables().some(({ name }) => name === this.newName())
  );

  protected add(): void {
    const name = this.newName();
    if (!name || this.isTaken()) return;
    const type = this.newType();
    const variable: NovelVariable = {
      name,
      type,
      initial: coerceValue('', type),
      label: this.newLabel().trim(),
      shown: false,
      ask: false,
    };
    this.store.update(config => ({
      ...config,
      variables: [...config.variables, variable],
    }));
    this.newLabel.set('');
  }

  protected change(name: string, part: Partial<NovelVariable>): void {
    this.store.update(config => ({
      ...config,
      variables: config.variables.map(variable =>
        variable.name === name ? { ...variable, ...part } : variable
      ),
    }));
  }

  /** Another kind of value: what it starts with has to be of that kind too. */
  protected setType(variable: NovelVariable, type: VariableType): void {
    this.change(variable.name, {
      type,
      initial: coerceValue(variable.initial, type),
      ask: variable.ask && type === 'text',
    });
  }

  protected setInitial(variable: NovelVariable, value: string): void {
    this.change(variable.name, { initial: coerceValue(value, variable.type) });
  }

  protected async remove(name: string, title: string): Promise<void> {
    const count = this.store.uses().get(name) ?? 0;
    const agreed =
      count === 0 ||
      (await this.dialogs.openConfirmationDialog({
        title: this.text('deleteTitle', { name: title }),
        message: this.text('deleteMessage', { count }),
        confirmText: this.text('deleteConfirm'),
      }));
    if (!agreed) return;
    this.store.update(config => ({
      ...config,
      variables: config.variables.filter(variable => variable.name !== name),
    }));
  }

  private text(key: string, params?: Record<string, unknown>): string {
    return this.transloco.translate(`visualNovel.state.${key}`, params);
  }
}
