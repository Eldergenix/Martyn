declare module "react-server-dom-parcel/server" {
  export function renderToReadableStream(element: import("react").ReactElement): ReadableStream<Uint8Array>;
}
declare module "react-server-dom-parcel/client.browser" {
  export function createFromReadableStream(input: ReadableStream<Uint8Array>): PromiseLike<import("react").ReactNode>;
}
