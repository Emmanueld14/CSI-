interface SerialPortInfo {
  usbVendorId?: number
  usbProductId?: number
}

interface SerialPortRequestOptions {
  filters?: SerialPortInfo[]
}

interface SerialOptions {
  baudRate: number
  bufferSize?: number
  dataBits?: 7 | 8
  flowControl?: 'none' | 'hardware'
  parity?: 'none' | 'even' | 'odd'
  stopBits?: 1 | 2
}

interface SerialPort extends EventTarget {
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  open(options: SerialOptions): Promise<void>
  close(): Promise<void>
  getInfo(): SerialPortInfo
}

interface Serial extends EventTarget {
  requestPort(options?: SerialPortRequestOptions): Promise<SerialPort>
  getPorts(): Promise<SerialPort[]>
}

interface Navigator {
  serial: Serial
}
