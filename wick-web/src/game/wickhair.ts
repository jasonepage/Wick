// SPDX-License-Identifier: MPL-2.0
//
//  Wick's hair: the lighter inner flame on top of his head. Four tongues of
//  fire on the shared fire engine (wickfire.ts, rig FIRE_HAIR); the two
//  middle ones are the tallest, so his "part" keeps jumping between them.
//  KeeperFire.swift is the iOS port.
//

import { FIRE_HAIR, FIRE_STYLE, fireLoops, firePath, fireRandom, fireTongues, type FireTongue } from "./wickfire.ts";

export const HAIR_STYLE = FIRE_STYLE;
export const HAIR_TONGUES = FIRE_HAIR.tongues;
export const HAIR_GRID = FIRE_HAIR.grid;
export const hairRandom = fireRandom;
export type HairTongue = FireTongue;

export function hairTongues(t: number, mood: string, flicker = 0.5, reduceMotion = false): FireTongue[] {
  return fireTongues(FIRE_HAIR, t, mood, flicker, reduceMotion);
}

export function hairLoops(t: number, mood: string, flicker = 0.5, reduceMotion = false): { x: number; y: number }[][] {
  return fireLoops(FIRE_HAIR, t, mood, flicker, reduceMotion);
}

/** The hair as SVG path text. Fill with the even-odd rule. */
export function hairPath(t: number, mood: string, flicker = 0.5, reduceMotion = false): string {
  return firePath(FIRE_HAIR, t, mood, flicker, reduceMotion);
}
