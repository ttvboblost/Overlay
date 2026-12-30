package com.boblost.studio.live

/** Physical orientation is clockwise; front and back lenses compensate in
 * opposite directions. Rotate only the camera sampler, never the scene quad. */
internal fun relativeFacecamRotation(sensor: Int, physical: Int, front: Boolean): Int =
    ((sensor + (if (front) -physical else physical)) % 360 + 360) % 360
