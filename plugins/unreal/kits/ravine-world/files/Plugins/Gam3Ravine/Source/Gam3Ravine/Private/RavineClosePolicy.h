#pragma once

#include <algorithm>
#include <array>
#include <tuple>

namespace Gam3RavineClose
{
constexpr int MaxTrees=24;
constexpr double EnterCm=1800.,ExitCm=2300.;

struct Key
{
    int X,Z,Slot,Ordinal;
    auto Order() const {return std::tie(X,Z,Slot,Ordinal);}
};
struct Candidate { Key Tree; double DistanceSq; };

inline double SpanDistanceSq(double EyeX,double EyeY,double EyeZ,double X,double Y,double Base,double Height)
{
    const double Dx=EyeX-X,Dy=EyeY-Y,Dz=EyeZ-std::clamp(EyeZ,Base,Base+Height);
    return Dx*Dx+Dy*Dy+Dz*Dz;
}

struct Selection
{
    explicit Selection(int Budget):Limit(std::clamp(Budget,0,MaxTrees)) {}
    void Consider(Key Tree,double DistanceSq,bool AlreadyClose)
    {
        const double Radius=AlreadyClose ? ExitCm : EnterCm;
        if (DistanceSq>Radius*Radius || !Limit) return;
        int At=0;
        while (At<Count && (Best[At].DistanceSq<DistanceSq ||
            (Best[At].DistanceSq==DistanceSq && Best[At].Tree.Order()<Tree.Order()))) ++At;
        if (At>=Limit) return;
        Count=std::min(Count+1,Limit);
        for (int I=Count-1; I>At; --I) Best[I]=Best[I-1];
        Best[At]={Tree,DistanceSq};
    }
    bool Contains(Key Tree) const
    {
        for (int I=0; I<Count; ++I) if (Best[I].Tree.Order()==Tree.Order()) return true;
        return false;
    }
    int Limit,Count=0;
    std::array<Candidate,MaxTrees> Best{};
};
}
