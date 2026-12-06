import { MechanicalModelDef } from '../types';
import { planetaryGearboxModel } from './planetaryGearbox';
import { inline4EngineModel } from './inline4Engine';
import { robotArm6AxisModel } from './robotArm6Axis';

export const MECHANICAL_MODELS: MechanicalModelDef[] = [
  planetaryGearboxModel,
  inline4EngineModel,
  robotArm6AxisModel,
];
