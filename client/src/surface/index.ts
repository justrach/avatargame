import bark from './bark.ts';
import bone from './bone.ts';
import cap from './cap.ts';
import cloth from './cloth.ts';
import crystal from './crystal.ts';
import dirt from './dirt.ts';
import frost from './frost.ts';
import hide from './hide.ts';
import iron from './iron.ts';
import type { Surface } from './kit.ts';
import litter from './litter.ts';
import masonry from './masonry.ts';
import mire from './mire.ts';
import paper from './paper.ts';
import pavers from './pavers.ts';
import planks from './planks.ts';
import ripple from './ripple.ts';
import rock from './rock.ts';
import sand from './sand.ts';
import snow from './snow.ts';
import thatch from './thatch.ts';
import turf from './turf.ts';

/** Every painted surface, in the order the shaders number them. */
export const SURFACES: Surface[] = [turf, litter, sand, snow, mire, dirt, rock, bark, planks, masonry, pavers, cloth, ripple, cap, iron, crystal, hide, paper, bone, frost, thatch];

export const LAYER = { turf: 0, litter: 1, sand: 2, snow: 3, mire: 4, dirt: 5, rock: 6, bark: 7, planks: 8, masonry: 9, pavers: 10, cloth: 11, ripple: 12, cap: 13, iron: 14, crystal: 15, hide: 16, paper: 17, bone: 18, frost: 19, thatch: 20 } as const;
export type LayerName = keyof typeof LAYER;
