#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

namespace Gam3CameraMotion
{
constexpr double Pi = 3.14159265358979323846;
constexpr double ReferenceAspect = 16.0 / 9.0;

inline double DampingAlpha(double HalfLife, double DeltaSeconds)
{
    if (DeltaSeconds <= 0.0)
    {
        return 0.0;
    }
    return HalfLife > 0.0 ? -std::expm1(-std::log(2.0) * DeltaSeconds / HalfLife) : 1.0;
}

inline double DampAngleDegrees(double Current, double Target, double Alpha)
{
    const double ShortestDelta = std::remainder(Target - Current, 360.0);
    return std::remainder(Current + ShortestDelta * Alpha, 360.0);
}

struct Frustum
{
    double TanHalfHorizontal;
    double TanHalfVertical;
};

inline Frustum MakeFrustum(double VerticalFovDegrees, double AspectRatio)
{
    const double TanHalfVertical = std::tan(std::clamp(VerticalFovDegrees, 5.0, 120.0) * Pi / 360.0);
    return {TanHalfVertical * AspectRatio, TanHalfVertical};
}

inline double HorizontalFovDegrees(double VerticalFovDegrees, double AspectRatio)
{
    return std::atan(MakeFrustum(VerticalFovDegrees, AspectRatio).TanHalfHorizontal) * 360.0 / Pi;
}

struct FrameAxis
{
    double Center;
    double HalfSize;
};

inline FrameAxis ClampFrameAxis(FrameAxis Zone)
{
    Zone.HalfSize = std::clamp(Zone.HalfSize, 0.0, 1.0);
    Zone.Center = std::clamp(Zone.Center, Zone.HalfSize - 1.0, 1.0 - Zone.HalfSize);
    return Zone;
}

// Screen coordinates run from -1 to +1. Move only the excess outside the zone.
inline double AxisShift(double Offset, double ViewHalfExtent, FrameAxis Zone)
{
    Zone = ClampFrameAxis(Zone);
    const double Min = (Zone.Center - Zone.HalfSize) * ViewHalfExtent;
    const double Max = (Zone.Center + Zone.HalfSize) * ViewHalfExtent;
    return Offset - std::clamp(Offset, Min, Max);
}

struct CameraSpace
{
    double Forward;
    double Right;
    double Up;
};

inline CameraSpace FramingShift(CameraSpace Offset, double Distance, Frustum View,
    FrameAxis Horizontal, FrameAxis Vertical, double Alpha)
{
    const double ForwardShift = Offset.Forward * Alpha;
    // Use the depth of the pose that will be displayed this frame. For a point
    // behind the camera, collapse the zone until the camera recovers.
    const double Depth = std::max(0.0, Distance + Offset.Forward - ForwardShift);
    return {
        ForwardShift,
        AxisShift(Offset.Right, Depth * View.TanHalfHorizontal, Horizontal) * Alpha,
        AxisShift(Offset.Up, Depth * View.TanHalfVertical, Vertical) * Alpha,
    };
}

inline bool IsTeleport(double TravelSquared, double Threshold)
{
    return Threshold > 0.0 && TravelSquared >= Threshold * Threshold;
}

struct ShakeOffset
{
    double Right = 0.0;
    double Up = 0.0;
    double Pitch = 0.0;
    double Yaw = 0.0;
};

inline double ShakePhase(std::uint32_t Seed, std::uint32_t Channel)
{
    // Unsigned overflow is defined, giving each seed and axis a repeatable phase.
    std::uint32_t Value = Seed + (Channel + 1u) * 0x9e3779b9u;
    Value = (Value ^ (Value >> 16)) * 0x85ebca6bu;
    Value = (Value ^ (Value >> 13)) * 0xc2b2ae35u;
    Value ^= Value >> 16;
    return static_cast<double>(Value) / 4294967296.0;
}

inline ShakeOffset SampleShake(double Elapsed, double Duration, std::uint32_t Seed)
{
    if (Elapsed <= 0.0 || Elapsed >= Duration)
    {
        return {};
    }

    const double Progress = Elapsed / Duration;
    const double Attack = std::min(1.0, Progress / 0.15);
    const double AttackEnvelope = Attack * Attack * (3.0 - 2.0 * Attack);
    const double Release = 1.0 - Progress;
    // Each axis gets 1/sqrt(2) of the amplitude to bound the size of each pair.
    const double Amplitude = AttackEnvelope * Release * Release / std::sqrt(2.0);
    const auto Axis = [=](double Hertz, std::uint32_t Channel)
    {
        return Amplitude * std::sin(2.0 * Pi * (Hertz * Elapsed + ShakePhase(Seed, Channel)));
    };
    return {Axis(13.0, 0), Axis(17.0, 1), Axis(11.0, 2), Axis(19.0, 3)};
}
}
