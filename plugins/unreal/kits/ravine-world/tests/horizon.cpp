#include "../files/Plugins/Gam3Ravine/Source/Gam3Ravine/Private/RavineHorizonWire.h"
#include <cassert>
#include <fstream>
#include <iostream>
#include <iterator>
#include <vector>
using namespace Gam3RavineWire;

int main(int argc,char** argv)
{
    // One signed partial page with a single child (-1,-1), three heights and one slot-6 crown.
    const std::vector<std::uint8_t> fixture={
        'G','3','H','1',1,0,0,0, 255,255,255,255,255,255,255,255,1,0,0,0,
        0,0,255,255,0,128, 0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,128,63,6,0,0,0};
    const auto check=[](const auto& bytes,unsigned mask)
    {
        return ReadHorizonPage(bytes.data(),bytes.size(),-1,-1,3,128,mask,[](const auto&){});
    };
    assert(PageCoordinate(-5)==-2 && PageCoordinate(-4)==-1 && PageCoordinate(-1)==-1);
    assert(PageCoordinate(0)==0 && PageCoordinate(3)==0 && PageCoordinate(4)==1);
    assert(check(fixture,0x8000) && !check(fixture,0xffff));
    for (unsigned i=0;i<fixture.size();++i) assert(!check(std::vector<std::uint8_t>(fixture.begin(),fixture.begin()+i),0x8000));
    auto bad=fixture; bad.push_back(0); assert(!check(bad,0x8000));
    bad=fixture; bad[0]='X'; assert(!check(bad,0x8000));
    for (std::uint8_t slot : {0,1,2,3,4,5,7})
    {
        bad=fixture; bad[46]=slot; assert(!check(bad,0x8000));
    }
    bad=fixture; bad[8]=0; assert(!check(bad,0x8000));
    bad=fixture; bad[16]=255; assert(!check(bad,0x8000));
    bad=fixture; bad[4]=2; bad.insert(bad.end(),fixture.begin()+8,fixture.end()); assert(!check(bad,0x8000));
    if (argc==1) return 0;
    if (argc!=7) return 2;
    std::ifstream input(argv[6],std::ios::binary);
    const std::vector<std::uint8_t> bytes{std::istreambuf_iterator<char>(input),{}};
    const int vertices=std::stoi(argv[3]);
    bool ok=ReadHorizonPage(bytes.data(),bytes.size(),std::stoi(argv[1]),std::stoi(argv[2]),vertices,
        std::stod(argv[4]),std::stoul(argv[5]),[&](const HorizonChild& child)
        {
            constexpr char hex[]="0123456789abcdef";
            std::cout<<child.X<<' '<<child.Z<<' '<<child.CrownCount<<' ';
            for (int i=0;i<vertices*2;++i)
            {
                const auto byte=child.Heights[i];
                std::cout.put(hex[byte>>4]).put(hex[byte&15]);
            }
            std::cout.put('\n');
        });
    return ok ? 0 : 1;
}
