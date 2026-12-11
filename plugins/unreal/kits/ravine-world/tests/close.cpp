#include "../files/Plugins/Gam3Ravine/Source/Gam3Ravine/Private/RavineClosePolicy.h"
#include "../files/Plugins/Gam3Ravine/Source/Gam3Ravine/Private/RavineWire.h"
#include <cassert>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>

int main(int argc,char** argv)
{
    using namespace Gam3RavineClose;
    const Key tree{-1,0,0,1};
    assert(SpanDistanceSq(5,1,500,0,0,0,1200)==26);
    assert(SpanDistanceSq(5,1,1500,0,0,0,1200)==90026);
    Selection near(MaxTrees);
    near.Consider(tree,EnterCm*EnterCm,false);
    assert(near.Contains(tree));
    Selection edge(MaxTrees);
    edge.Consider(tree,2100.*2100.,false);
    assert(!edge.Contains(tree));
    edge.Consider(tree,2100.*2100.,true);
    assert(edge.Contains(tree));
    Selection beyond(MaxTrees);
    beyond.Consider(tree,2301.*2301.,true);
    assert(!beyond.Count);
    Selection capped(1000);
    for (int i=100;i>=0;--i) capped.Consider({0,0,0,i},1.,false);
    assert(capped.Count==24 && capped.Best[0].Tree.Ordinal==0 && capped.Best[23].Tree.Ordinal==23);
    if (argc==1) return 0;
    if (argc!=5) return 2;
    const double x=100.*std::stod(argv[2]), y=100.*std::stod(argv[4]), z=100.*std::stod(argv[3]);
    Selection picked(MaxTrees);
    int eligible=0;
    for (const auto& entry:std::filesystem::directory_iterator(argv[1]))
    {
        if (entry.path().extension()!=".instances") continue;
        const std::string name=entry.path().stem().string();
        const auto sep=name.find('_');
        const int cx=std::stoi(name.substr(0,sep)),cz=std::stoi(name.substr(sep+1));
        std::ifstream file(entry.path(),std::ios::binary);
        std::uint8_t raw[Gam3RavineWire::RecordBytes]; int index[2]{};
        while (file.read(reinterpret_cast<char*>(raw),sizeof(raw)))
        {
            Gam3RavineWire::Record r;
            assert(Gam3RavineWire::ReadRecord(raw,128,false,r));
            if (r.Palette>1) continue;
            const double d=SpanDistanceSq(x,y,z,100.*(128.*cx+r.X),100.*(128.*cz+r.Z),100.*r.Y,(r.Palette==0 ? 1200. : 400.)*r.Scale);
            if (d<=EnterCm*EnterCm) ++eligible;
            picked.Consider({cx,cz,int(r.Palette),index[r.Palette]++},d,false);
        }
        assert(file.eof() && file.gcount()==0);
    }
    assert(picked.Count==std::min(eligible,MaxTrees));
    std::cout<<"eligible "<<eligible<<" close "<<picked.Count<<'\n';
}
