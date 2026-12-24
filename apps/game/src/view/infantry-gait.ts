import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';

export const infantryLegAttribute = 'infantryLeg';
// The battlefield shader uses the signed XY channels instead of tint. Babylon
// enables INSTANCESCOLOR only on meshes carrying this thin-instance buffer.
export const infantryGaitAttribute = VertexBuffer.ColorInstanceKind;

export const infantryGaitDeclaration = `
  #if defined(THIN_INSTANCES) && defined(INSTANCESCOLOR)
    attribute vec2 ${infantryLegAttribute};

    void strideLeg(inout vec3 pose) {
      float weight = ${infantryLegAttribute}.x;
      if (weight == 0.) return;
      vec2 gait = instanceColor.xy * sign(weight);
      float mounted = ${infantryLegAttribute}.y;
      pose.z += gait.x * mix(.36, .48, mounted) * abs(weight);
      pose.y += max(0., gait.y) * mix(.19, .23, mounted) * abs(weight);
    }
  #endif
`;
