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
};
inline bool ReadRecord(const std::uint8_t* P, double CellM, bool Medium, Record& Out)
{
    Out = {ReadFloat(P), ReadFloat(P+4), ReadFloat(P+8), ReadFloat(P+12), ReadFloat(P+16), ReadU32(P+20)};
    return Out.X >= 0 && Out.X < CellM && Out.Z >= 0 && Out.Z < CellM &&
           std::isfinite(Out.Y) && std::isfinite(Out.Yaw) && std::isfinite(Out.Scale) &&
           Out.Scale > 0 && (Medium ? (Out.Palette == 1 || Out.Palette == 2 || Out.Palette == 6) : Out.Palette < 6);
}
inline bool ReadHorizonCrown(const std::uint8_t* P, double CellM, Record& Out)
{
    return ReadRecord(P,CellM,true,Out) && Out.Palette == 6;
}

}
