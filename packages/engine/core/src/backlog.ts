// Historial ligero en RAM (diálogo), separado de assets multimedia.

export type BacklogEntry = {
  seq: number;
  sceneId: string;
  ip: number;
  characterId: string;
  speakerName: string;
  speakerColor: string;
  text: string;
};

function cloneEntry(entry: BacklogEntry): BacklogEntry {
  return {
    seq: entry.seq,
    sceneId: entry.sceneId,
    ip: entry.ip,
    characterId: entry.characterId,
    speakerName: entry.speakerName,
    speakerColor: entry.speakerColor,
    text: entry.text,
  };
}

export class BacklogBuffer {
  private readonly maxEntries: number;
  private buffer: Array<BacklogEntry | undefined>;
  private start = 0;
  private count = 0;
  private nextSeq = 1;

  constructor(maxEntries = 200) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError(
        `maxEntries inválido: ${String(maxEntries)} (se esperaba un entero >= 1)`,
      );
    }
    this.maxEntries = maxEntries;
    this.buffer = new Array<BacklogEntry | undefined>(maxEntries);
  }

  push(entry: Omit<BacklogEntry, "seq">): BacklogEntry {
    const stored: BacklogEntry = Object.freeze({
      seq: this.nextSeq,
      sceneId: entry.sceneId,
      ip: entry.ip,
      characterId: entry.characterId,
      speakerName: entry.speakerName,
      speakerColor: entry.speakerColor,
      text: entry.text,
    });
    this.nextSeq += 1;

    if (this.count < this.maxEntries) {
      const index = (this.start + this.count) % this.maxEntries;
      this.buffer[index] = stored;
      this.count += 1;
    } else {
      this.buffer[this.start] = stored;
      this.start = (this.start + 1) % this.maxEntries;
    }

    return cloneEntry(stored);
  }

  getEntries(): BacklogEntry[] {
    const result: BacklogEntry[] = [];
    for (let i = 0; i < this.count; i += 1) {
      const index = (this.start + i) % this.maxEntries;
      const entry = this.buffer[index];
      if (entry !== undefined) {
        result.push(cloneEntry(entry));
      }
    }
    return result;
  }

  getOlder(beforeSeq: number, limit: number): BacklogEntry[] {
    if (!Number.isFinite(limit) || limit <= 0) {
      return [];
    }
    const max = Math.floor(limit);
    const older = this.getEntries().filter((entry) => entry.seq < beforeSeq);
    if (older.length <= max) {
      return older;
    }
    return older.slice(older.length - max);
  }

  getLastSeq(): number {
    if (this.count === 0) {
      return 0;
    }
    const index = (this.start + this.count - 1) % this.maxEntries;
    return this.buffer[index]?.seq ?? 0;
  }

  size(): number {
    return this.count;
  }

  truncateAfter(seq: number): void {
    const remaining = this.getEntries().filter((entry) => entry.seq <= seq);
    this.rebuild(remaining);
    this.nextSeq = Math.max(1, seq + 1);
  }

  restore(entries: readonly BacklogEntry[]): void {
    const cloned = entries.map((entry) =>
      cloneEntry({
        seq: entry.seq,
        sceneId: entry.sceneId,
        ip: entry.ip,
        characterId: entry.characterId,
        speakerName: entry.speakerName,
        speakerColor: entry.speakerColor,
        text: entry.text,
      }),
    );
    cloned.sort((a, b) => a.seq - b.seq);
    const kept =
      cloned.length > this.maxEntries
        ? cloned.slice(cloned.length - this.maxEntries)
        : cloned;

    this.rebuild(kept);

    let maxSeq = 0;
    for (const entry of kept) {
      if (entry.seq > maxSeq) {
        maxSeq = entry.seq;
      }
    }
    this.nextSeq = Math.max(this.nextSeq, maxSeq + 1);
  }

  clear(): void {
    this.buffer = new Array<BacklogEntry | undefined>(this.maxEntries);
    this.start = 0;
    this.count = 0;
    this.nextSeq = 1;
  }

  private rebuild(entries: BacklogEntry[]): void {
    this.buffer = new Array<BacklogEntry | undefined>(this.maxEntries);
    this.start = 0;
    this.count = Math.min(entries.length, this.maxEntries);
    const offset = entries.length - this.count;
    for (let i = 0; i < this.count; i += 1) {
      const entry = entries[offset + i];
      if (entry !== undefined) {
        this.buffer[i] = Object.freeze(cloneEntry(entry));
      }
    }
  }
}
