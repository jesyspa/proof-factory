// Authored campaign data. Canvas placement belongs to the source file, not to
// the proof or to the next editor's machine graph.
import { CONTAINER_KINDS } from '../campaign/container-implementations.mjs';
import type { ContainerKind, ZoneConfigurations } from '../campaign/container-implementations.mjs';

export interface StarterPlacement { x: number; y: number; level?: number }
export type Starter =
  | { kind: 'const'; name: string }
  | { kind: 'built' | 'match' | 'self' | 'lambda' | ContainerKind; name?: never };
export type StartingBlock = Starter & StarterPlacement;

const features = ['match', 'self', 'build', 'lambda', 'pi', 'blueprint', 'numerals', ...CONTAINER_KINDS] as const;
export type Allows = { constants: string[] } & Partial<Record<(typeof features)[number], boolean>>;
export type DeclaredType = { name: string; signature: string } & (
  | { constructors: Record<string, string>; fields?: never }
  | { fields: Record<string, string>; constructors?: never }
);

export interface Level {
  id: string; title: string; intro: string; outro: string; star?: boolean;
  kind: 'theorem' | 'def'; statement: string; solution: string;
  allows: Allows; noInfer?: string[]; startingBlocks?: StartingBlock[];
}
export interface Chapter {
  id: string; title: string; intro: string; levels: Level[]; types?: DeclaredType[];
  zones?: ZoneConfigurations;
}
export interface CampaignManifest {
  title: string; intro: string; chapters: string[]; stars?: boolean; hint?: boolean;
}

function invalid(at: string, message: string): never { throw new Error(`${at}: ${message}`); }
function object(value: unknown, at: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid(at, 'expected an object');
  return value as Record<string, unknown>;
}
function text(value: unknown, at: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(at, 'expected a non-empty string');
  return value;
}
function bool(value: unknown, at: string): boolean {
  if (typeof value !== 'boolean') invalid(at, 'expected a boolean');
  return value;
}
function coordinate(value: unknown, at: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid(at, 'expected a finite number');
  return value;
}
function list<T>(value: unknown, at: string, item: (value: unknown, at: string) => T): T[] {
  if (!Array.isArray(value)) invalid(at, 'expected an array');
  return value.map((v, i) => item(v, `${at}[${i}]`));
}
function stringMap(value: unknown, at: string): Record<string, string> {
  return Object.fromEntries(Object.entries(object(value, at)).map(([k, v]) => [k, text(v, `${at}.${k}`)]));
}

export function parseManifest(value: unknown, at = 'campaign.json'): CampaignManifest {
  const { title, intro, chapters, stars, hint } = object(value, at);
  const files = list(chapters, `${at}.chapters`, (value, path) => {
    const file = text(value, path);
    if (!/^(?:[\w-]+\/)*[\w-]+\.json$/.test(file)) invalid(path, 'expected a relative chapter JSON path');
    return file;
  });
  if (!files.length || new Set(files).size !== files.length) invalid(`${at}.chapters`, 'expected a non-empty list of distinct chapter paths');
  return {
    title: text(title, `${at}.title`), intro: text(intro, `${at}.intro`), chapters: files,
    ...(stars === undefined ? {} : { stars: bool(stars, `${at}.stars`) }),
    ...(hint === undefined ? {} : { hint: bool(hint, `${at}.hint`) }),
  };
}

function parseType(value: unknown, at: string): DeclaredType {
  const { name, signature, constructors, fields } = object(value, at);
  const base = { name: text(name, `${at}.name`), signature: text(signature, `${at}.signature`) };
  if (constructors !== undefined && fields === undefined) return { ...base, constructors: stringMap(constructors, `${at}.constructors`) };
  if (fields !== undefined && constructors === undefined) return { ...base, fields: stringMap(fields, `${at}.fields`) };
  return invalid(at, 'expected exactly one of constructors or fields');
}

function parseStartingBlock(value: unknown, at: string, allows: Allows): StartingBlock {
  const { kind, name, x, y, level } = object(value, at);
  const placement: StarterPlacement = { x: coordinate(x, `${at}.x`), y: coordinate(y, `${at}.y`) };
  if (level !== undefined) {
    if (typeof level !== 'number' || !Number.isSafeInteger(level) || level < 0) invalid(`${at}.level`, 'expected a non-negative integer');
    placement.level = level;
  }
  switch (kind) {
    case 'const': {
      const constant = text(name, `${at}.name`);
      if (!allows.constants.includes(constant)) invalid(`${at}.name`, `${constant} is not in the palette`);
      return { kind, name: constant, ...placement };
    }
    case 'built': case 'match': case 'self': case 'lambda': case 'map': case 'bind':
      if (name !== undefined) invalid(`${at}.name`, 'only a constant starter has a name');
      if (!allows[kind === 'built' ? 'build' : kind]) invalid(`${at}.kind`, `${kind} is not enabled`);
      return { kind, ...placement };
    default: return invalid(`${at}.kind`, 'expected const, built, match, self, lambda, map or bind');
  }
}

function parseLevel(value: unknown, at: string): Level {
  const { id, title, intro, outro, star, kind, statement, solution, allows, noInfer, startingBlocks } = object(value, at);
  if (typeof id === 'string') at = `${at} (${id})`;
  if (kind !== 'theorem' && kind !== 'def') invalid(`${at}.kind`, 'expected theorem or def');
  const a = object(allows, `${at}.allows`);
  for (const k of Object.keys(a)) if (k !== 'constants' && !features.some((f) => f === k)) invalid(`${at}.allows.${k}`, 'unknown palette feature');
  const palette: Allows = { constants: list(a.constants, `${at}.allows.constants`, text) };
  for (const k of features) if (a[k] !== undefined) palette[k] = bool(a[k], `${at}.allows.${k}`);
  return {
    id: text(id, `${at}.id`), title: text(title, `${at}.title`), intro: text(intro, `${at}.intro`), outro: text(outro, `${at}.outro`),
    kind, statement: text(statement, `${at}.statement`), solution: text(solution, `${at}.solution`), allows: palette,
    ...(star === undefined ? {} : { star: bool(star, `${at}.star`) }),
    ...(noInfer === undefined ? {} : { noInfer: list(noInfer, `${at}.noInfer`, (value, path) => {
      const entry = text(value, path);
      if (!/^\S+ \d+$/.test(entry) || !Number.isSafeInteger(Number(entry.split(' ')[1]))) invalid(path, 'expected a block and argument index');
      return entry;
    }) }),
    ...(startingBlocks === undefined ? {} : { startingBlocks: list(startingBlocks, `${at}.startingBlocks`, (value, path) => parseStartingBlock(value, path, palette)) }),
  };
}

export function parseChapter(value: unknown, at: string): Chapter {
  const { id, title, intro, levels, types, zones } = object(value, at);
  if (typeof id === 'string') at = `${at} (${id})`;
  const jobs = list(levels, `${at}.levels`, parseLevel);
  if (!jobs.length) invalid(`${at}.levels`, 'expected at least one level');
  const ids = new Set<string>();
  for (const job of jobs) {
    if (ids.has(job.id)) invalid(`${at}.levels`, `duplicate level ${job.id}`);
    ids.add(job.id);
  }
  const containerZones: Chapter['zones'] = zones === undefined ? undefined : {};
  if (containerZones) {
    const z = object(zones, `${at}.zones`);
    for (const k of CONTAINER_KINDS) if (z[k] !== undefined) containerZones[k] = stringMap(z[k], `${at}.zones.${k}`);
  }
  return {
    id: text(id, `${at}.id`), title: text(title, `${at}.title`), intro: text(intro, `${at}.intro`), levels: jobs,
    ...(types === undefined ? {} : { types: list(types, `${at}.types`, parseType) }),
    ...(containerZones === undefined ? {} : { zones: containerZones }),
  };
}
