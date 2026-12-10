#include "Gam3CameraMotionMath.h"

#include <cstdlib>
#include <iostream>

using namespace Gam3CameraMotion;

namespace
{
void Check(bool Condition, const char* Message)
{
    if (!Condition)
    {
        std::cerr << Message << '\n';
        std::exit(EXIT_FAILURE);
    }
}

void Near(double Actual, double Expected, const char* Message)
{
    // More than rounding noise for the double-precision sums and trigonometry here.
    if (!(std::abs(Actual - Expected) <= 1e-10))
    {
        std::cerr << Message << ": expected " << Expected << ", got " << Actual << '\n';
        std::exit(EXIT_FAILURE);
    }
}

void TestDamping()
{
    Near(DampingAlpha(0.25, 0.25), 0.5, "half-life closes half the gap");
    Near(DampingAlpha(0.0, 0.01), 1.0, "zero half-life snaps");
    Near(DampingAlpha(0.0, 0.0), 0.0, "zero elapsed time holds the pose");
    Near(DampingAlpha(0.2, -0.01), 0.0, "negative elapsed time holds the pose");

    const auto PositionAt = [](int Steps)
    {
        const double Alpha = DampingAlpha(0.25, 1.0 / Steps);
        double Position = 0.0;
        for (int I = 0; I < Steps; ++I)
        {
            Position += (100.0 - Position) * Alpha;
        }
        return Position;
    };
    Near(PositionAt(30), 93.75, "30 fps after four half-lives");
    Near(PositionAt(144), 93.75, "144 fps after four half-lives");
    Near(DampingAlpha(1.0, 1e-20) / 1e-20, std::log(2.0), "very small time steps still damp");
}

void TestRotation()
{
    Near(std::abs(DampAngleDegrees(179.0, -179.0, 0.5)), 180.0, "yaw crosses the positive wrap");
    Near(std::abs(DampAngleDegrees(-179.0, 179.0, 0.5)), 180.0, "yaw crosses the negative wrap");
    Near(DampAngleDegrees(350.0, 20.0, 0.5), 5.0, "unnormalized current yaw uses the shortest arc");
    Near(DampAngleDegrees(10.0, 730.0, 0.5), 10.0, "full turns cause no motion");

    const double DesiredYaw = -145.0;
    const double First = DampAngleDegrees(170.0, DesiredYaw, DampingAlpha(0.2, 0.07));
    const double Split = DampAngleDegrees(First, DesiredYaw, DampingAlpha(0.2, 0.13));
    Near(Split, DampAngleDegrees(170.0, DesiredYaw, 0.5), "yaw damping composes across frame lengths");
}

void TestFraming()
{
    const Frustum View = MakeFrustum(90.0, 1.0);
    const FrameAxis Zone{0.0, 0.2};
    CameraSpace Shift = FramingShift({0.0, 50.0, -50.0}, 500.0, View, Zone, Zone, 1.0);
    Near(Shift.Right, 0.0, "inside the horizontal zone");
    Near(Shift.Up, 0.0, "inside the vertical zone");

    Shift = FramingShift({0.0, 150.0, -160.0}, 500.0, View, Zone, Zone, 1.0);
    Near(Shift.Right, 50.0, "crossing the right edge moves by the excess");
    Near(Shift.Up, -60.0, "crossing the lower edge moves by the excess");

    Shift = FramingShift({500.0, 180.0, 0.0}, 500.0, View, Zone, Zone, 0.5);
    Near(Shift.Forward, 250.0, "depth is damped");
    Near(Shift.Right, 15.0, "zone uses the depth after damping");

    Shift = FramingShift({-500.0, 50.0, 0.0}, 100.0, View, Zone, Zone, 0.5);
    Near(Shift.Right, 25.0, "recover without a singularity when the target is behind the camera");

    const FrameAxis OffCentre{0.35, 0.15};
    Near(AxisShift(125.0, 500.0, OffCentre), 0.0, "off-centre zone holds the pose");
    Near(AxisShift(300.0, 500.0, OffCentre), 50.0, "off-centre zone moves to its outer edge");
    Near(ClampFrameAxis({1.0, 0.4}).Center, 0.6, "zone stays on-screen");
    Near(ClampFrameAxis({1.0, 2.0}).Center, 0.0, "oversized zones clamp to the viewport");

    const FrameAxis ScreenCenter{0.35, 0.0};
    const CameraSpace Snap = FramingShift({}, 500.0, View, ScreenCenter, ScreenCenter, 1.0);
    Near(-Snap.Right / 500.0, 0.35, "reset projects the target at the requested horizontal centre");
    Near(-Snap.Up / 500.0, 0.35, "reset projects the target at the requested vertical centre");

    for (const double Aspect : {16.0 / 9.0, 4.0 / 3.0, 9.0 / 16.0, 21.0 / 9.0})
    {
        const Frustum FrustumAtAspect = MakeFrustum(40.0, Aspect);
        Near(FrustumAtAspect.TanHalfVertical, View.TanHalfVertical * std::tan(20.0 * Pi / 180.0),
            "vertical FOV is invariant across aspects");
        const double HorizontalFov = HorizontalFovDegrees(40.0, Aspect);
        Near(std::tan(HorizontalFov * Pi / 360.0) / Aspect, FrustumAtAspect.TanHalfVertical,
            "horizontal FOV reconstructs the same vertical FOV");
        const CameraSpace Correction = FramingShift({0.0, 150.0, 0.0}, 500.0, FrustumAtAspect, Zone, Zone, 1.0);
        const double ScreenX = (150.0 - Correction.Right) / (500.0 * FrustumAtAspect.TanHalfHorizontal);
        Near(ScreenX, Zone.HalfSize, "the displayed anchor lands at the same screen-space edge");
    }
}

void TestResetAndShake()
{
    Check(!IsTeleport(1000000.0, 0.0), "zero threshold disables automatic teleport detection");
    Check(!IsTeleport(9999.0, 100.0), "movements below threshold are followed");
    Check(IsTeleport(10000.0, 100.0), "threshold comparison is inclusive");

    const auto ShakeSize = [](ShakeOffset Sample)
    {
        return std::max(std::hypot(Sample.Right, Sample.Up), std::hypot(Sample.Pitch, Sample.Yaw));
    };
    constexpr double Duration = 0.4;
    constexpr std::uint32_t Seed = 2047;
    Near(ShakeSize(SampleShake(0.0, Duration, Seed)), 0.0, "a pulse starts at the base pose");
    Near(ShakeSize(SampleShake(Duration, Duration, Seed)), 0.0, "a pulse ends at the base pose");
    Near(ShakeSize(SampleShake(1.0, Duration, Seed)), 0.0, "expired pulses stay at the base pose");
    Check(ShakeSize(SampleShake(1e-6, Duration, Seed)) < 1e-8, "attack eases continuously from zero");
    Check(ShakeSize(SampleShake(Duration - 1e-6, Duration, Seed)) < 1e-8, "release eases continuously to zero");

    const ShakeOffset A = SampleShake(0.075, Duration, Seed);
    const ShakeOffset Replay = SampleShake(0.075, Duration, Seed);
    Check(A.Right == Replay.Right && A.Up == Replay.Up && A.Pitch == Replay.Pitch && A.Yaw == Replay.Yaw,
        "the same seed and time replay the same offset");
    Check(std::abs(A.Right - SampleShake(0.075, Duration, Seed + 1).Right) > 0.01,
        "different seeds yield distinct offsets");
    for (int I = 1; I < 400; ++I)
    {
        Check(ShakeSize(SampleShake(I * Duration / 400.0, Duration, Seed)) <= 1.0,
            "both shake magnitudes remain bounded");
    }
}
}

int main()
{
    TestDamping();
    TestRotation();
    TestFraming();
    TestResetAndShake();
}
