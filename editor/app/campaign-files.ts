// A campaign's files, fetched as the player needs them: the manifest when the
// player chooses the campaign, and one shift at a time.
import { parseChapter, parseManifest } from '../../campaign/schema.mjs';
import type { CampaignManifest } from '../../campaign/schema.mjs';
import { Shift } from '../level.ts';
import type { ShiftSource } from './state.ts';

export class CampaignFiles implements ShiftSource {
  readonly id: string;
  manifest?: CampaignManifest;
  private dir: string;
  private file: string;
  private loadingManifest?: Promise<CampaignManifest>;
  // The one shift held: the last one asked for.
  private held?: { c: number; loading: Promise<Shift>; shift?: Shift };

  constructor(id: string, dir: string, file = 'campaign.json') { this.id = id; this.dir = dir; this.file = file; }

  get outline() { return this.manifest?.outline ?? []; }
  shift(c: number) { return this.held?.c === c ? this.held.shift : undefined; }

  open(): Promise<CampaignManifest> {
    this.loadingManifest ??= this.get(this.file).then((v) => this.manifest = parseManifest(v, `${this.id}/${this.file}`));
    this.loadingManifest.catch(() => { this.loadingManifest = undefined; });
    return this.loadingManifest;
  }

  // The shift at position c, built without building any of its jobs. Asking
  // for another shift lets this one go.
  load(c: number): Promise<Shift> {
    if (this.held?.c === c) return this.held.loading;
    const file = (this.manifest?.chapters ?? [])[c];
    if (file === undefined) return Promise.reject(new Error(`${this.id}: no topic ${c}`));
    const held: NonNullable<typeof this.held> = { c, loading: this.get(file).then((v) => held.shift = new Shift(parseChapter(v, `${this.id}/${file}`))) };
    held.loading.catch(() => { if (this.held === held) this.held = undefined; });
    this.held = held;
    return held.loading;
  }

  private async get(file: string): Promise<unknown> {
    try {
      const response = await fetch(`${this.dir}${file}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (cause) {
      throw new Error(`${this.id}/${file}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    }
  }
}
