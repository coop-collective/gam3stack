#pragma once
#include "RavineWire.h"
#include <cstddef>

namespace Gam3RavineWire
{
constexpr int PageWidth = 4;
constexpr int MaxHorizonVertices = 4096;
constexpr int MaxPageCrowns = 4096;
constexpr int MaxPageBytes = 8 + 16*(12 + MaxHorizonVertices*2) + MaxPageCrowns*RecordBytes;

inline int PageCoordinate(int Child)
{
    return Child/PageWidth - (Child%PageWidth < 0);
}

struct HorizonChild
{
    std::int32_t X,Z;
    std::uint32_t CrownCount;
    const std::uint8_t* Heights;
    const std::uint8_t* Crowns;
};

template<class Visitor>
bool ReadHorizonPage(const std::uint8_t* Bytes, std::size_t Size, int PX, int PZ,
    unsigned VertexCount, double CellM, std::uint16_t ExpectedMask, Visitor Visit)
{
    if (Size<8 || Size>MaxPageBytes || std::memcmp(Bytes,"G3H1",4) ||
        VertexCount<3 || VertexCount>MaxHorizonVertices) return false;
    const auto Count=ReadU32(Bytes+4);
    if (!Count || Count>16) return false;
    unsigned Seen=0, TotalCrowns=0;
    std::size_t Offset=8;
    for (unsigned I=0; I<Count; ++I)
    {
        if (Size-Offset<12) return false;
        const auto X=ReadU32(Bytes+Offset), Z=ReadU32(Bytes+Offset+4);
        HorizonChild Child{};
        std::memcpy(&Child.X,&X,4);
        std::memcpy(&Child.Z,&Z,4);
        Child.CrownCount=ReadU32(Bytes+Offset+8);
        if (PageCoordinate(Child.X)!=PX || PageCoordinate(Child.Z)!=PZ ||
            Child.CrownCount>MaxPageCrowns-TotalCrowns) return false;
        const unsigned Bit=1u << ((X&3u) + PageWidth*(Z&3u));
        if (!(ExpectedMask&Bit) || (Seen&Bit)) return false;
        Seen|=Bit;
        TotalCrowns+=Child.CrownCount;
        Offset+=12;
        const std::size_t Length=VertexCount*2+Child.CrownCount*RecordBytes;
        if (Size-Offset<Length) return false;
        Child.Heights=Bytes+Offset;
        Child.Crowns=Child.Heights+VertexCount*2;
        for (unsigned J=0; J<Child.CrownCount; ++J)
        {
            Record Crown;
            if (!ReadHorizonCrown(Child.Crowns+J*RecordBytes,CellM,Crown)) return false;
        }
        Visit(Child);
        Offset+=Length;
    }
    return Seen==ExpectedMask && Offset==Size;
}
}
