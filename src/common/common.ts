import { reactive } from "vue"

/* ------------------------------------------ *
 * Utility
 * ------------------------------------------ */

export type RecursivePartial<T> = {
  [P in keyof T]?: T[P] extends (infer U)[]
    ? RecursivePartial<U>[]
    : T[P] extends (infer U)[] | undefined
      ? RecursivePartial<U>[]
      : T[P] extends object
        ? RecursivePartial<T[P]>
        : T[P] extends object | undefined
          ? RecursivePartial<T[P]>
          : T[P]
}

declare class Id<T extends string> {
  // Never read: it only keeps the type apart from a plain T.
  // oxlint-disable-next-line no-unused-private-class-members
  private IDENTITY: T
}

export type Reactive<T> = Id<"Reactive"> & T

export function Reactive<T extends object>(value: T): Reactive<T> {
  // An object that is already reactive comes back as it is.
  return reactive(value) as unknown as Reactive<T>
}

export interface ReadonlyRef<T> {
  readonly value: T
}

export function nonNull<T>(val?: T | null, name = "Parameter"): T {
  if (val === undefined || val === null) {
    throw new Error(`${name} is null`)
  }
  return val
}
