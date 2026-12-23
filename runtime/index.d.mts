export interface Elements {
  i8: Int8Array<ArrayBuffer>
  u8: Uint8Array<ArrayBuffer>
  i16: Int16Array<ArrayBuffer>
  u16: Uint16Array<ArrayBuffer>
  i32: Int32Array<ArrayBuffer>
  u32: Uint32Array<ArrayBuffer>
  i64: BigInt64Array<ArrayBuffer>
  u64: BigUint64Array<ArrayBuffer>
  f32: Float32Array<ArrayBuffer>
  f64: Float64Array<ArrayBuffer>
  bool: Uint8Array<ArrayBuffer>
}

export type Scalar = keyof Elements
export type Source = WebAssembly.Module | BufferSource
export type Location = Source | URL | string | Response
export interface Options { profile?: boolean }

export interface ABI {
  readonly format: 1
  readonly compiler: string
  readonly target: "wasm32-unknown-unknown"
  readonly stateVersion: string
  readonly records: readonly {
    readonly name: string
    readonly size: number
    readonly align: number
    readonly fields: readonly { readonly name: string, readonly type: Scalar, readonly offset: number }[]
  }[]
  readonly functions: readonly {
    readonly name: string
    readonly params: readonly {
      readonly name: string
      readonly type: string
      readonly kind: "value" | "slice" | "ref"
      readonly mutable: boolean
    }[]
    readonly result: Scalar | "void"
  }[]
}

declare const brand: unique symbol
export interface BufferHandle<T extends Scalar = Scalar> {
  readonly [brand]: T
  readonly length: number
  readonly byteLength: number
  /** Borrow briefly. Read this property again after allocations, calls or a swap. */
  readonly view: Elements[T]
  dispose(): void
}
export type RecordHandle<T> = T & { readonly [brand]: T, dispose(): void }
export interface RecordArray<T> {
  readonly [brand]: T[]
  readonly length: number
  at(index: number): T
  dispose(): void
}
export interface RecordFactory<T> {
  (initial?: Partial<T>): RecordHandle<T>
  array(length: number): RecordArray<T>
}
export interface RemoteBuffer<T extends Scalar> {
  readonly [brand]: T
  readonly length: number
  read(): Promise<Elements[T]>
  write(value: Elements[T]): Promise<void>
  dispose(): Promise<void>
}
export interface RemoteRecord<T> {
  readonly [brand]: T
  readonly length: 1
  read(): Promise<T>
  write(value: Partial<T>): Promise<void>
  dispose(): Promise<void>
}

export interface Stats {
  status: "ready" | "trapped" | "disposed"
  profile: boolean
  calls: number
  traps: number
  allocations: number
  frees: number
  bytesIn: number
  bytesOut: number
  swaps: number
  migratedBytes: number
  elapsedMs: number
  functions: Record<string, { calls: number, elapsedMs: number }>
  liveHandles: number
  liveBytes: number
  memoryBytes: number
}
export interface InstanceBase {
  readonly buffer: { readonly [K in Scalar]: (length: number) => BufferHandle<K> }
  stats(): Stats
  frame(): Stats
  swap(source: Source): number
  dispose(): void
}
export interface WorkerBase {
  readonly buffer: { readonly [K in Scalar]: (length: number) => Promise<RemoteBuffer<K>> }
  readonly shared: { readonly [K in Scalar]: (length: number) => SharedElements[K] }
  stats(): Promise<Stats>
  frame(): Promise<Stats>
  swap(source: Location): Promise<number>
  terminate(): Promise<void>
}

export interface SharedElements {
  i8: Int8Array<SharedArrayBuffer>
  u8: Uint8Array<SharedArrayBuffer>
  i16: Int16Array<SharedArrayBuffer>
  u16: Uint16Array<SharedArrayBuffer>
  i32: Int32Array<SharedArrayBuffer>
  u32: Uint32Array<SharedArrayBuffer>
  i64: BigInt64Array<SharedArrayBuffer>
  u64: BigUint64Array<SharedArrayBuffer>
  f32: Float32Array<SharedArrayBuffer>
  f64: Float64Array<SharedArrayBuffer>
  bool: Uint8Array<SharedArrayBuffer>
}

export function loadModule(source: Location): Promise<WebAssembly.Module>
export function readABI(module: WebAssembly.Module): ABI
export function create(source: Source, options?: Options & { expected?: ABI }): InstanceBase
export function worker(source: Location, options?: Options & { expected?: ABI }): Promise<WorkerBase>
export function inspect(api: InstanceBase, options?: {
  parent?: HTMLElement, title?: string, interval?: number
  copyLimit?: number, growthFrames?: number, onWarning?: (message: string, stats: Stats) => void
}): { element: HTMLElement, frame(): Stats, dispose(): void }

type Vertex = Exclude<Scalar, "i64" | "u64" | "f64">
export function threeAttribute<A>(
  THREE: { BufferAttribute: new(array: Elements[Vertex], size: number, normalized?: boolean) => A },
  source: BufferHandle<Vertex>, itemSize: number, normalized?: boolean
): { attribute: A, update(start?: number, count?: number): A, dispose(): void }

export function writeGL(gl: Pick<WebGLRenderingContext, "bufferSubData">, target: number,
  source: BufferHandle, byteOffset?: number): number
export function writeGPU<B>(queue: { writeBuffer(buffer: B, offset: number, source: Elements[Scalar]): void },
  destination: B, source: BufferHandle, byteOffset?: number): number
