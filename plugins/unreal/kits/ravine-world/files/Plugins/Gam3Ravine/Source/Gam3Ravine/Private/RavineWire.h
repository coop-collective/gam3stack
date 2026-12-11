#pragma once

#include <cmath>
#include <cstdint>
#include <cstring>

namespace Gam3RavineWire
{
constexpr int RecordBytes = 24;

inline std::uint32_t ReadU32(const std::uint8_t* P)
{
    return std::uint32_t(P[0]) | (std::uint32_t(P[1]) << 8) |
           (std::uint32_t(P[2]) << 16) | (std::uint32_t(P[3]) << 24);
}
inline float ReadFloat(const std::uint8_t* P)
{
    const auto Bits = ReadU32(P);
    float V;
    static_assert(sizeof(V) == sizeof(Bits));
    std::memcpy(&V, &Bits, sizeof(V));
    return V;
}
inline double HeightCm(const std::uint8_t* P, double MinM, double MaxM)
{
    const auto Sample = std::uint32_t(P[0]) | (std::uint32_t(P[1]) << 8);
    return 100.0 * (MinM + (MaxM - MinM) * (Sample / 65535.0));
}
struct Record
{
    float X, Y, Z, Yaw, Scale;
    std::uint32_t Palette;
    float Pitch = 0;
    bool BankShrub = false, Ivy = false;
};
inline bool ReadRecord(const std::uint8_t* P, double CellM, bool Medium, Record& Out, bool SlopeGround = false, bool BankShrubs = false, bool IvyVines = false)
{
    Out = {ReadFloat(P), ReadFloat(P+4), ReadFloat(P+8), ReadFloat(P+12), ReadFloat(P+16), ReadU32(P+20)};
    if (Medium && SlopeGround && (Out.Palette & 0xffff00ffu) == 3)
    {
        const int Encoded = int(Out.Palette >> 8);
        Out.Pitch = (Encoded < 128 ? Encoded : Encoded-256) / 128.f;
        Out.Palette = 3;
    }
    if (BankShrubs && Out.Palette == 0x00000102u)
    {
        Out.Palette = 2;
        Out.BankShrub = true;
    }
    if (IvyVines && Out.Palette == 0x00000105u)
    {
        Out.Palette = 5;
        Out.Ivy = true;
    }
    return Out.X >= 0 && Out.X < CellM && Out.Z >= 0 && Out.Z < CellM &&
           std::isfinite(Out.Y) && std::isfinite(Out.Yaw) && std::isfinite(Out.Scale) &&
           Out.Scale > 0 && (Medium ? (Out.Palette > 0 && Out.Palette <= 6) : Out.Palette < 6);
}
inline bool ReadHorizonCrown(const std::uint8_t* P, double CellM, Record& Out)
{
    return ReadRecord(P,CellM,true,Out) && Out.Palette == 6;
}

}
