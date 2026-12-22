import {
  type Component,
  type Type,
  ɵNG_COMP_DEF as NG_COMP_DEF,
} from '@angular/core';
import { type MetadataOverride, TestBed } from '@angular/core/testing';
import { afterAll, beforeAll } from 'vitest';

/**
 * Overrides a component for every test in the enclosing `describe`, compiling
 * its template once.
 *
 * `TestBed.overrideComponent` in a `beforeEach` compiles the whole template
 * again for every test: about 100 ms each for a large page. This compiles the
 * overridden component in a `beforeAll`, keeps the result on the class until
 * the `afterAll`, and leaves each test to build its own TestBed as usual.
 *
 * Use it to swap imports for stubs. For providers use
 * `TestBed.overrideProvider`, which needs no compilation, reaches the
 * component's own injector, and can take a new mock for every test.
 */
export function overrideComponentOnce<T>(
  component: Type<T>,
  override: MetadataOverride<Component>
): void {
  let original: PropertyDescriptor | undefined;

  beforeAll(async () => {
    original = Object.getOwnPropertyDescriptor(component, NG_COMP_DEF);
    await TestBed.configureTestingModule({ imports: [component] })
      .overrideComponent(component, override)
      .compileComponents();
    const definition = (component as unknown as Record<string, unknown>)[
      NG_COMP_DEF
    ];
    // Puts the original definition back, so ours goes on after it.
    TestBed.resetTestingModule();
    Object.defineProperty(component, NG_COMP_DEF, {
      value: definition,
      configurable: true,
      writable: true,
    });
  });

  afterAll(() => {
    if (original) {
      Object.defineProperty(component, NG_COMP_DEF, original);
    }
  });
}
