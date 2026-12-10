#include "../files/Plugins/Gam3Ravine/Source/Gam3Ravine/Private/RavineWire.h"

#include <array>
#include <cassert>
#include <fstream>
#include <iostream>
#include <string>

using namespace Gam3RavineWire;

int main(int argc, char** argv)
{
    const std::uint8_t heights[] = {0,0,255,255,0,128};
    assert(HeightCm(heights,-24,192) == -2400);
    assert(HeightCm(heights+2,-24,192) == 19200);
    assert(std::abs(HeightCm(heights+4,-24,192) - 8400.164797436484) < 1e-7);

    // x=1.25, y=-2.5, z=64, yaw=1, scale=0.5 and palette 4.
    std::array<std::uint8_t, RecordBytes> bytes = {0,0,160,63,0,0,32,192,0,0,128,66,0,0,128,63,0,0,0,63,4,0,0,0};
    Record r;
    assert(ReadRecord(bytes.data(),128,false,r));
    assert(r.X==1.25f && r.Y==-2.5f && r.Z==64.f && r.Yaw==1.f && r.Scale==.5f && r.Palette==4);
    assert(!ReadRecord(bytes.data(),64,false,r));
    for (std::uint8_t slot = 0; slot <= 7; ++slot)
    {
        bytes[20]=slot;
        assert(ReadRecord(bytes.data(),128,false,r) == (slot < 6));
        assert(ReadRecord(bytes.data(),128,true,r) == (slot > 0 && slot <= 6));
        assert(ReadHorizonCrown(bytes.data(),128,r) == (slot == 6));
    }
    bytes[20]=6;
    assert(ReadHorizonCrown(bytes.data(),128,r));
    bytes[16]=bytes[17]=bytes[18]=bytes[19]=0;
    assert(!ReadRecord(bytes.data(),128,true,r));
    bytes[19]=63; // restore scale 0.5
    bytes[20]=5; bytes[21]=1;
    for (bool medium : {false,true})
    {
        assert(!ReadRecord(bytes.data(),128,medium,r,true,true));
        assert(ReadRecord(bytes.data(),128,medium,r,true,true,true));
        assert(r.Ivy && !r.BankShrub && r.Palette==5 && r.Pitch==0);
    }
    assert(!ReadHorizonCrown(bytes.data(),128,r));
    bytes[21]=2;
    assert(!ReadRecord(bytes.data(),128,true,r,true,true,true));
    bytes[21]=1; bytes[22]=1;
    assert(!ReadRecord(bytes.data(),128,true,r,true,true,true));

    std::array<unsigned long long,7> counts{};
    std::array<unsigned long long,7> medium{};
    for (int i=1; i<argc; ++i)
    {
        const std::string path=argv[i];
        const bool proxy=path.size()>=6 && path.substr(path.size()-6)==".proxy";
        std::ifstream input(path,std::ios::binary);
        if (!input) return 1;
        while (input.read(reinterpret_cast<char*>(bytes.data()),bytes.size()))
        {
            if (!ReadRecord(bytes.data(),128,proxy,r)) return 2;
            if (proxy && r.Palette!=6) ++medium[r.Palette];
            else ++counts[r.Palette];
        }
        if (!input.eof() || input.gcount()!=0) return 3;
    }
    for (auto count: counts) std::cout << count << ' ';
    std::cout << '\n';
    if (medium[1] || medium[2])
        std::cout << "Medium understory " << medium[1] << " subcanopy, " << medium[2] << " shrubs\n";
    if (medium[3]) std::cout << "Medium ground " << medium[3] << " clumps\n";
    if (medium[4] || medium[5])
        std::cout << "Medium cliff " << medium[4] << " rocks, " << medium[5] << " vines\n";
}
