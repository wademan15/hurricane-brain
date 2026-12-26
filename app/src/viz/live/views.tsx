/** The live pictures built on the shared stage. What each light means is written at the top of its scene file. */
import { auroraScene } from '../aurora/scene.ts';
import { brainScene } from '../brain/scene.ts';
import { spiralScene } from '../spiral/scene.ts';
import { waterScene } from '../water/scene.ts';
import { LiveStage, type LiveStageProps } from './LiveStage.tsx';

export type LivePictureProps = Omit<LiveStageProps, 'scene' | 'name'>;
export const BrainView = (p: LivePictureProps) => <LiveStage {...p} scene={brainScene} name="Brain" />;
export const SpiralView = (p: LivePictureProps) => <LiveStage {...p} scene={spiralScene} name="Spiral" />;
export const WaterView = (p: LivePictureProps) => <LiveStage {...p} scene={waterScene} name="Water" />;
export const AuroraView = (p: LivePictureProps) => <LiveStage {...p} scene={auroraScene} name="Aurora" />;
