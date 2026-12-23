// World Pack Formations: cliffs as assemblies. Overlapping scanned pieces in tiers over every steep face, and towers of
// stacked blocks near them. What they cover is written back as masks, and their ledges come out as points for plants.
#include "WorldPackPCG.h"
#include "WorldPack.h"
#include "PCGContext.h"
#include "Data/PCGBasePointData.h"
#include "Engine/StaticMesh.h"
#include "Helpers/PCGBlueprintHelpers.h"
#include "Metadata/PCGMetadata.h"
#include "StaticMeshResources.h"

DEFINE_LOG_CATEGORY_STATIC(LogWorldFormations, Log, All);

namespace
{
	struct FPiece { FSoftObjectPath Path; UStaticMesh* Mesh = nullptr; FVector Size, Center; double Bottom = 0; TArray<FVector3f> Points; TArray<uint32> Triangles; TArray<TPair<FVector, FVector>> Skin; };
	struct FPlaced { FTransform At; int32 Piece; bool bTower; };

	bool Load(const FString& Path, FPiece& Out)
	{
		Out.Path = FWorldPack::AssetPath(Path); Out.Mesh = LoadObject<UStaticMesh>(nullptr, *Path); if (!Out.Mesh || !Out.Mesh->GetRenderData()) return false;
		const FBox Box = Out.Mesh->GetBoundingBox(); Out.Size = Box.GetSize(); Out.Center = Box.GetCenter(); Out.Bottom = Box.Min.Z;
		const FStaticMeshLODResources& Lod = Out.Mesh->GetRenderData()->LODResources[0]; const auto& Vertices = Lod.VertexBuffers.PositionVertexBuffer;
		for (uint32 K = 0; K < Vertices.GetNumVertices(); ++K) Out.Points.Add(Vertices.VertexPosition(K)); Lod.IndexBuffer.GetCopy(Out.Triangles);
		// An even skin of points, about one for each 0.15 square metres, with outward normals.
		FRandomStream Rand(7); double Carry = 0;
		for (int32 T = 0; T + 2 < Out.Triangles.Num(); T += 3)
		{
			const FVector A(Out.Points[Out.Triangles[T]]), B(Out.Points[Out.Triangles[T + 1]]), C(Out.Points[Out.Triangles[T + 2]]); const FVector N = FVector::CrossProduct(C - A, B - A); const double Area = N.Length() / 2; if (Area < 1e-3) continue;
			for (Carry += Area / 1500; Carry > 0; Carry -= 1) { double U = Rand.FRand(), V = Rand.FRand(); if (U + V > 1) { U = 1 - U; V = 1 - V; } Out.Skin.Emplace(A + (B - A) * U + (C - A) * V, N / (2 * Area)); }
		}
		return Out.Points.Num() > 0;
	}

	/** Highest rock over a square, seen from above. */
	struct FTops
	{
		double X0, Y0, Cell; int32 W, H; TArray<float> Z;
		FTops(const FBox& Box, double InCell) : X0(Box.Min.X), Y0(Box.Min.Y), Cell(InCell), W(FMath::Max(1, FMath::CeilToInt32((Box.Max.X - Box.Min.X) / InCell))), H(FMath::Max(1, FMath::CeilToInt32((Box.Max.Y - Box.Min.Y) / InCell))) { Z.Init(-1e9f, W * H); }
		float At(double X, double Y) const { const int32 I = FMath::FloorToInt32((X - X0) / Cell), J = FMath::FloorToInt32((Y - Y0) / Cell); return I < 0 || J < 0 || I >= W || J >= H ? -1e9f : Z[J * W + I]; }
		void Draw(const FVector& A, const FVector& B, const FVector& C)
		{
			const double D = (B.Y - C.Y) * (A.X - C.X) + (C.X - B.X) * (A.Y - C.Y); if (FMath::Abs(D) < 1e-6) return;
			const int32 I0 = FMath::Max(0, FMath::FloorToInt32((FMath::Min3(A.X, B.X, C.X) - X0) / Cell - .5)), I1 = FMath::Min(W - 1, FMath::CeilToInt32((FMath::Max3(A.X, B.X, C.X) - X0) / Cell)), J0 = FMath::Max(0, FMath::FloorToInt32((FMath::Min3(A.Y, B.Y, C.Y) - Y0) / Cell - .5)), J1 = FMath::Min(H - 1, FMath::CeilToInt32((FMath::Max3(A.Y, B.Y, C.Y) - Y0) / Cell));
			for (int32 J = J0; J <= J1; ++J) for (int32 I = I0; I <= I1; ++I)
			{
				const double X = X0 + (I + .5) * Cell, Y = Y0 + (J + .5) * Cell, U = ((B.Y - C.Y) * (X - C.X) + (C.X - B.X) * (Y - C.Y)) / D, V = ((C.Y - A.Y) * (X - C.X) + (A.X - C.X) * (Y - C.Y)) / D;
				if (U < -.001 || V < -.001 || U + V > 1.001) continue; float& Top = Z[J * W + I]; Top = FMath::Max(Top, float(U * A.Z + V * B.Z + (1 - U - V) * C.Z));
			}
		}
	};

	class FFormationsElement : public IPCGElement
	{
	public:
		virtual bool CanExecuteOnlyOnMainThread(FPCGContext*) const override { return true; }
		virtual bool IsCacheable(const UPCGSettings*) const override { return false; }
		virtual bool ExecuteInternal(FPCGContext* Context) const override
		{
			const auto* S = Context->GetInputSettings<UPCGWorldPackFormationsSettings>(); const auto Pack = FWorldPack::Get(S->PackDir); const FWorldPackGrid* Height = Pack ? Pack->Grid(TEXT("height")) : nullptr; if (!Height) return true;
			TArray<FPiece> Pieces; TArray<int32> Walls, Blocks; const auto Bring = [&](const TArray<FString>& Paths, TArray<int32>& Out) { for (const FString& Path : Paths) { FPiece P; if (Load(Path, P)) { Out.Add(Pieces.Num()); Pieces.Add(MoveTemp(P)); } else UE_LOG(LogWorldFormations, Error, TEXT("Cannot read %s"), *Path); } };
			Bring(S->WallMeshes, Walls); Bring(S->BlockMeshes, Blocks); if (Walls.IsEmpty()) return true;
			const auto Grids = [&](const FString& Names) { TArray<const FWorldPackGrid*> Out; TArray<FString> List; Names.ParseIntoArray(List, TEXT(",")); for (FString& N : List) if (const auto* G = Pack->Grid(N.TrimStartAndEnd())) Out.Add(G); return Out; };
			const auto Rock = Grids(S->RockMask), Avoid = Grids(S->Avoid); const auto Sum = [](const TArray<const FWorldPackGrid*>& G, double X, double Y) { float V = 0; for (const auto* One : G) V += One->Sample(X, Y); return V; };
			const auto H = [&](double X, double Y) { return double(Height->Sample(X, Y)); };
			const auto Normal = [&](double X, double Y, double R) { return FVector(H(X - R, Y) - H(X + R, Y), H(X, Y - R) - H(X, Y + R), 2 * R).GetSafeNormal(); };
			const auto Slope = [](const FVector& N) { return FMath::RadiansToDegrees(FMath::Acos(FMath::Clamp(N.Z, -1., 1.))); };
			FBox Box = Context->ExecutionSource.IsValid() ? Context->ExecutionSource->GetExecutionState().GetBounds() : FBox(ForceInit); const double Edge = Pack->Size / 2 - 2000; if (!Box.IsValid) Box = FBox(FVector(-Edge), FVector(Edge));
			const double X0 = FMath::Max(Box.Min.X, -Edge), X1 = FMath::Min(Box.Max.X, Edge), Y0 = FMath::Max(Box.Min.Y, -Edge), Y1 = FMath::Min(Box.Max.Y, Edge); TArray<FPlaced> All;

			// The rock of one world is bedded in one direction: every piece lies along the same tilted planes, a few degrees off.
			FRandomStream Beds(int32(S->Salt) * 6151 + 11); const double Dip = FMath::DegreesToRadians(S->Bedding), Strike = Beds.FRand() * UE_TWO_PI; const FVector Bed(FMath::Sin(Dip) * FMath::Cos(Strike), FMath::Sin(Dip) * FMath::Sin(Strike), FMath::Cos(Dip));

			// The outermost rock or ground seen along Face at P, as a distance from P.
			TMap<FIntVector, TArray<FVector>> Skins; const double SkinBin = 300; const auto BinOf = [](const FVector& P, double B) { return FIntVector(FMath::FloorToInt32(P.X / B), FMath::FloorToInt32(P.Y / B), FMath::FloorToInt32(P.Z / B)); };
			const auto Surface = [&](const FVector& P, const FVector& Face, double Reach)
			{
				double Best = -Reach; for (double T = Reach; T > -Reach; T -= 60) { const FVector Q = P + Face * T; if (H(Q.X, Q.Y) > Q.Z) { Best = T; break; } }
				for (double T = -Reach; T <= Reach; T += SkinBin) { const FIntVector Key = BinOf(P + Face * T, SkinBin); for (int32 A = -1; A <= 1; ++A) for (int32 B = -1; B <= 1; ++B) for (int32 C = -1; C <= 1; ++C) if (const auto* List = Skins.Find(Key + FIntVector(A, B, C))) for (const FVector& Q : *List) { const FVector D = Q - P; const double Along = D | Face; if (Along > Best && Along < Reach && (D - Face * Along).SizeSquared() < 170. * 170.) Best = Along; } }
				return Best;
			};
			const auto AddSkin = [&](const FPlaced& One) { for (const auto& Skin : Pieces[One.Piece].Skin) { const FVector Q = One.At.TransformPosition(Skin.Key); Skins.FindOrAdd(BinOf(Q, SkinBin)).Add(Q); } };

			// 1. Walls, in three sizes: a few very large masses, middle pieces that break their edges, small ones in the joints. Each lies on the surface that the larger ones made.
			struct FSize { double Step; float Min, Max, Gap; double Back; }; const FSize Sizes[] = { { S->WallStep * 3.2, S->BigScaleMin, S->BigScaleMax, .5f, .35 }, { S->WallStep, S->WallScaleMin, S->WallScaleMax, S->WallOverlap, 1. }, { S->WallStep * .7, S->SmallScaleMin, S->SmallScaleMax, .8f, 1.3 } };
			struct FKept { FVector P; double Wide, Tall; }; TArray<FKept> Larger; int32 Counts[3] = {}, Dropped = 0;
			const auto Apart = [](const FVector& P, const FKept& O) { const FVector D = P - O.P; return FMath::Sqrt(FMath::Square(FVector2D(D.X, D.Y).Size() / O.Wide) + FMath::Square(D.Z / O.Tall)); };
			for (int32 Class = 0; Class < 3; ++Class)
			{
				struct FTry { FVector P, N; float Scale, Luck; int32 Piece; double Turn, Roll; bool bMirror, bOver; }; TArray<FTry> Tries; const FSize& Z = Sizes[Class]; if (Z.Max <= 0) continue; const double Radius = Class ? S->SlopeRadius : S->SlopeRadius * 3;
				for (int64 J = FMath::FloorToInt64(Y0 / Z.Step); J * Z.Step < Y1; ++J) for (int64 I = FMath::FloorToInt64(X0 / Z.Step); I * Z.Step < X1; ++I)
				{
					FRandomStream Rand(int32(HashCombine(HashCombine(GetTypeHash(I), GetTypeHash(J)), uint32(S->Salt * 3 + Class) * 7919u))); const double X = (I + Rand.FRand()) * Z.Step, Y = (J + Rand.FRand()) * Z.Step; const FVector N = Normal(X, Y, Radius); const double Angle = Slope(N), Drift = FMath::PerlinNoise2D(FVector2D(X, Y) / 3800 + S->Salt * 7.3) * S->WallDrift; if (Angle < S->WallSlope + Drift - (Class ? 0 : 3) || H(X, Y) < S->MinHeight) continue;
					if (Rock.Num() && Angle < S->WallSlope + 10 && Sum(Rock, X, Y) < .2f) continue; const float Scale = FMath::Lerp(Z.Min, Z.Max, FMath::Square(Rand.FRand())); const FVector Fore = FVector(N.X, N.Y, 0).GetSafeNormal() * 500 * Scale; if (Sum(Avoid, X, Y) > .3f || Sum(Avoid, X + Fore.X, Y + Fore.Y) > .5f) continue;
					Tries.Add({ FVector(X, Y, H(X, Y)), N, Scale, Rand.FRand(), Walls[Rand.RandHelper(Walls.Num())], Rand.FRandRange(-1.f, 1.f), Rand.FRandRange(-4., 4.) * (Class ? 3 : 1), Rand.FRand() < .5f, Rand.FRand() < .1f });
				}
				Tries.Sort([](const FTry& A, const FTry& B) { return A.Scale * (.6f + .4f * A.Luck) > B.Scale * (.6f + .4f * B.Luck); }); TMap<FIntVector, TArray<int32>> Near; TArray<FKept> Kept; const double Bin = 800 * Z.Max; const int32 First = All.Num();
				for (const FTry& T : Tries)
				{
					const FPiece& P = Pieces[T.Piece]; const FKept Me{ T.P, P.Size.X * T.Scale / 2, P.Size.Z * T.Scale / 2 }; const FIntVector Key = BinOf(T.P, Bin); bool bFree = true;
					for (int32 A = -1; A <= 1 && bFree; ++A) for (int32 B = -1; B <= 1 && bFree; ++B) for (int32 C = -1; C <= 1 && bFree; ++C) if (const auto* List = Near.Find(Key + FIntVector(A, B, C))) for (const int32 K : *List)
					{
						const FKept& O = Kept[K]; if (Apart(T.P, { O.P, (O.Wide + Me.Wide) * Z.Gap, (O.Tall + Me.Tall) * Z.Gap }) < 1) { bFree = false; break; }
					}
					if (!bFree) continue; double Rim = 9; for (const FKept& O : Larger) Rim = FMath::Min(Rim, Apart(T.P, O)); if (Class == 1 && Rim < .84 && !T.bOver) continue; if (Class == 2 && (Rim < .7 || Rim > 1.2) && !T.bOver) continue;
					// Gentler faces tip back just enough to stay in the slope. Smaller pieces stand more upright and leave ledges.
					const FVector Out = FVector(T.N.X, T.N.Y, 0).GetSafeNormal().RotateAngleAxis(T.Turn * S->WallTurn, FVector::UpVector); const double Tip = FMath::DegreesToRadians(FMath::Max(0., 90 - Slope(T.N) - S->StepBack * Z.Back)); const FVector Face = Out * FMath::Cos(Tip) + FVector::UpVector * FMath::Sin(Tip);
					const FQuat Q = FQuat(Face, FMath::DegreesToRadians(T.Roll)) * FRotationMatrix::MakeFromYZ(Face, Bed).ToQuat(); const FVector Scale(T.bMirror ? -T.Scale : T.Scale, T.Scale, T.Scale), Half = P.Size * T.Scale / 2; const double Reach = FMath::Max(900., Half.Z * .9);
					// Lay it on what is there, then push it in until its back corners are covered. One that would still hang in the air is left out.
					FVector At = T.P + Face * Surface(T.P, Face, Reach); double Gap = 0; for (int32 K = 0; K < 4; ++K) { const FVector Corner = At + Q.RotateVector(FVector((K & 1 ? .72 : -.72) * Half.X, 0, (K & 2 ? .72 : -.72) * Half.Z)); Gap = FMath::Max(Gap, -Surface(Corner, Face, Reach)); }
					const double Room = Half.Y * 2 * (1 - S->WallInset), Push = FMath::Max(0., Gap - Half.Y * .8); if (Push > Room * (Class ? .8 : 1.6)) { ++Dropped; continue; }
					At -= Face * (Half.Y * 2 * S->WallInset + Push - Half.Y * .5); All.Add({ FTransform(Q, At - Q.RotateVector(P.Center * Scale), Scale), T.Piece, false }); Near.FindOrAdd(Key).Add(Kept.Add(Me)); ++Counts[Class];
				}
				Larger.Append(Kept); if (Class < 2 && Sizes[Class + 1].Max > 0) for (int32 K = First; K < All.Num(); ++K) AddSkin(All[K]);
			}
			const int32 WallCount = All.Num();

			// 2. Towers. Groups stand at the spots given, or else near steep rock on ground that is not water, road or a camera's place.
			TArray<FVector2D> Spots = S->GroupSpots; if (Spots.IsEmpty() && S->bTowers && S->GroupSpacing > 100) for (int64 J = FMath::FloorToInt64(Y0 / S->GroupSpacing); J * S->GroupSpacing < Y1; ++J) for (int64 I = FMath::FloorToInt64(X0 / S->GroupSpacing); I * S->GroupSpacing < X1; ++I)
			{
				FRandomStream Rand(int32(HashCombine(HashCombine(GetTypeHash(I * 31 + 7), GetTypeHash(J)), uint32(S->Salt) * 104729u))); if (Rand.FRand() > S->GroupChance) continue; FVector2D Best(0); double Top = 0;
				for (int32 K = 0; K < 24; ++K)
				{
					const FVector2D P((I + Rand.FRand()) * S->GroupSpacing, (J + Rand.FRand()) * S->GroupSpacing); if (P.X < X0 || P.X > X1 || P.Y < Y0 || P.Y > Y1 || H(P.X, P.Y) < S->MinHeight || Slope(Normal(P.X, P.Y, 300)) > S->TowerSlopeMax) continue;
					double Steep = 0, Wet = 0; for (int32 A = 0; A < 12; ++A) { const double R = A % 2 ? 2600 : 1400, C = FMath::Cos(A * UE_TWO_PI / 12), D = FMath::Sin(A * UE_TWO_PI / 12); Steep += Slope(Normal(P.X + C * R, P.Y + D * R, 400)) > S->WallSlope - 6; Wet = FMath::Max(Wet, double(Sum(Avoid, P.X + C * 700, P.Y + D * 700))); }
					const double Score = (Steep >= 1 ? .5 + FMath::Min(Steep, 5.) / 10 : 0) * (1 - FMath::Clamp(Wet * 2, 0., 1.)); if (Score > Top) { Top = Score; Best = P; }
				}
				if (Top >= .3) Spots.Add(Best);
			}
			// One closed block, turned, mirrored, stood on its head and stretched a little, seated at its middle.
			const auto Block = [&](FRandomStream& Rand, const FVector& Middle, float Scale, double Yaw, double Lean) { const int32 Pick = Blocks[Rand.RandHelper(Blocks.Num())]; const FPiece& P = Pieces[Pick]; const FVector Own(Scale * Rand.FRandRange(.88f, 1.14f) * (Rand.FRand() < .5f ? -1 : 1), Scale * Rand.FRandRange(.95f, 1.45f), Scale * Rand.FRandRange(.88f, 1.12f));
				const FQuat Q = FQuat::FindBetweenNormals(FVector::UpVector, Bed) * FQuat(FRotator(Rand.FRandRange(-1.f, 1.f) * Lean, Yaw, (Rand.FRand() < .4f ? 180 : 0) + Rand.FRandRange(-1.f, 1.f) * Lean)); All.Add({ FTransform(Q, Middle - Q.RotateVector(P.Center * Own), Own), Pick, true }); return P.Size * Own.GetAbs(); };
			int32 Groups = 0; if (Blocks.Num() && S->bTowers) for (const FVector2D& Best : Spots)
			{
				FRandomStream Rand(int32(HashCombine(HashCombine(GetTypeHash(int64(Best.X)), GetTypeHash(int64(Best.Y))), uint32(S->Salt) * 104729u))); if (Best.X < X0 || Best.X > X1 || Best.Y < Y0 || Best.Y > Y1) continue; ++Groups; const int32 Count = Rand.RandRange(S->TowersMin, S->TowersMax); const float Heading = Rand.FRand() * UE_TWO_PI;
				for (int32 K = 0; K < Count; ++K)
				{
					// The first tower is the tallest. The others string out from it, lower and slimmer, in a ragged line that leans on it.
					const float Away = K ? S->TowerGap * (.5f + .45f * K) * Rand.FRandRange(.75f, 1.2f) : 0, Angle = Heading + (K % 2 ? 0 : UE_PI) + Rand.FRandRange(-.9f, .9f), Rank = FMath::Pow(1.f - float(K) / FMath::Max(1, Count), 1.3f); const double X = Best.X + FMath::Cos(Angle) * Away, Y = Best.Y + FMath::Sin(Angle) * Away;
					if (X < X0 || X > X1 || Y < Y0 || Y > Y1 || Sum(Avoid, X, Y) > .15f || Slope(Normal(X, Y, 300)) > 48) continue; float Scale = FMath::Lerp(S->TowerScaleMin, S->TowerScaleMax, Rank) * Rand.FRandRange(.8f, 1.15f); const int32 Tiers = FMath::Max(1, FMath::RoundToInt32(S->TiersMax * (.35f + .65f * Rank) * Rand.FRandRange(.8f, 1.1f))); double Yaw = Rand.FRand() * 360; FVector2D C(X, Y);
					double Z = 1e9; for (int32 A = 0; A < 8; ++A) Z = FMath::Min(Z, H(X + FMath::Cos(A * UE_PI / 4) * 420 * Scale, Y + FMath::Sin(A * UE_PI / 4) * 420 * Scale)); Z -= 200 * Scale;
					for (int32 T = 0; T < Tiers; ++T)
					{
						// Blocks of unequal height, crossed, make one tier, so its top is a step and never a slab. The next one starts well inside it and is smaller, which leaves no flat underside.
						double Rise = 0; const double Tall = Pieces[Blocks[0]].Size.Z * Scale; for (int32 A = 0; A < 3; ++A) { const float Own = Scale * (A ? Rand.FRandRange(.55f, .85f) : 1.f); const double Off = A ? Rand.FRandRange(120.f, 300.f) * Scale : 0, Way = Rand.FRand() * UE_TWO_PI; const double Up = Tall * Own / Scale * .5; const FVector Size = Block(Rand, FVector(C.X + FMath::Cos(Way) * Off, C.Y + FMath::Sin(Way) * Off, Z + Up), Own, Yaw + A * 70 + Rand.FRandRange(-15.f, 15.f), 5); if (!A) Rise = Size.Z; }
						// Smaller blocks wrapped around the joint hide it.
						if (T + 1 < Tiers) for (int32 A = 0, M = Rand.RandRange(3, 5); A < M; ++A) { const double Way = (A + Rand.FRand() * .7) * UE_TWO_PI / M, Off = Rand.FRandRange(230.f, 380.f) * Scale; Block(Rand, FVector(C.X + FMath::Cos(Way) * Off, C.Y + FMath::Sin(Way) * Off, Z + Rise * Rand.FRandRange(.45f, .85f)), Scale * Rand.FRandRange(.26f, .5f), FMath::RadiansToDegrees(Way) + 90 + Rand.FRandRange(-25.f, 25.f), 9); }
						Z += Rise * Rand.FRandRange(.5f, .68f); Yaw += Rand.FRandRange(25.f, 70.f); Scale *= Rand.FRandRange(.66f, .88f); C += FVector2D(Rand.FRandRange(-90.f, 90.f), Rand.FRandRange(-90.f, 90.f)) * Scale;
					}
					// Fallen and leaning pieces at the foot.
					for (int32 A = 0, M = K ? 2 : 5; A < M; ++A) { const double Way = Rand.FRand() * UE_TWO_PI, Own = FMath::Lerp(S->TowerScaleMin, S->TowerScaleMax, Rank), Off = Rand.FRandRange(450.f, 820.f) * Own, PX = X + FMath::Cos(Way) * Off, PY = Y + FMath::Sin(Way) * Off; if (Sum(Avoid, PX, PY) > .15f) continue; const float Small = Own * Rand.FRandRange(.2f, .48f); Block(Rand, FVector(PX, PY, H(PX, PY) + 150 * Small), Small, FMath::RadiansToDegrees(Way) + 90, 24); }
				}
			}

			// 3. What the rock covers, seen from above, for whatever grows or lies around it.
			FTops Tops(FBox(FVector(X0 - 3000, Y0 - 3000, 0), FVector(X1 + 3000, Y1 + 3000, 0)), 40); TArray<FVector> Moved;
			for (const FPlaced& One : All) { const FPiece& P = Pieces[One.Piece]; Moved.SetNum(P.Points.Num()); for (int32 K = 0; K < Moved.Num(); ++K) Moved[K] = One.At.TransformPosition(FVector(P.Points[K])); for (int32 T = 0; T + 2 < P.Triangles.Num(); T += 3) Tops.Draw(Moved[P.Triangles[T]], Moved[P.Triangles[T + 1]], Moved[P.Triangles[T + 2]]); }
			const int32 Samples = Height->Samples; const double Cell = Pack->Size / (Samples - 1); TArray<float> Cover, Foot; Cover.SetNumZeroed(Samples * Samples);
			for (int32 J = 0; J < Samples; ++J) for (int32 I = 0; I < Samples; ++I) Cover[J * Samples + I] = Tops.At(I * Cell - Pack->Size / 2, J * Cell - Pack->Size / 2) > Height->Values[J * Samples + I] + 20 ? 1.f : 0.f;
			Foot = Cover; const int32 Reach = FMath::Max(1, FMath::RoundToInt32(S->FootReach / Cell / 2)); TArray<float> Swap; Swap.SetNumZeroed(Foot.Num());
			for (int32 Pass = 0; Pass < 4; ++Pass) { const int32 A = Pass % 2 ? Samples : 1, B = Pass % 2 ? 1 : Samples; for (int32 L = 0; L < Samples; ++L) { double Run = 0; const auto Read = [&](int32 K) { return Foot[L * B + FMath::Clamp(K, 0, Samples - 1) * A]; }; for (int32 K = -Reach; K <= Reach; ++K) Run += Read(K); for (int32 K = 0; K < Samples; ++K) { Swap[L * B + K * A] = float(Run / (2 * Reach + 1)); Run += Read(K + Reach + 1) - Read(K - Reach); } } ::Swap(Foot, Swap); }
			for (float& V : Foot) V = FMath::Clamp(V * 3.f, 0.f, 1.f);
			Pack->Publish(S->MaskName, MoveTemp(Cover)); Pack->Publish(S->MaskName + TEXT("_foot"), MoveTemp(Foot));

			const auto Emit = [&](FName Pin, int32 Count, TFunctionRef<void(int32, FPCGPoint&, UPCGMetadata*)> Fill)
			{
				UPCGBasePointData* Data = FPCGContext::NewPointData_AnyThread(Context); Data->SetNumPoints(Count, false); Data->AllocateProperties(EPCGPointNativeProperties::All); FPCGPointValueRanges Out(Data, false);
				for (int32 K = 0; K < Count; ++K) { FPCGPoint Point; Point.Steepness = 1.f; Point.Density = 1.f; Point.MetadataEntry = PCGInvalidEntryKey; Fill(K, Point, Data->MutableMetadata()); Point.Seed = UPCGBlueprintHelpers::ComputeSeedFromPosition(Point.Transform.GetLocation()); Out.SetFromPoint(K, Point); }
				FPCGTaggedData& Tagged = Context->OutputData.TaggedData.Emplace_GetRef(); Tagged.Data = Data; Tagged.Pin = Pin;
			};
			Emit(TEXT("Rocks"), All.Num(), [&](int32 K, FPCGPoint& Point, UPCGMetadata* Meta) { Point.Transform = All[K].At; auto* Mesh = Meta->FindOrCreateAttribute<FSoftObjectPath>(TEXT("Mesh")); Point.MetadataEntry = Meta->AddEntry(); Mesh->SetValue(Point.MetadataEntry, Pieces[All[K].Piece].Path); });

			// 4. Ledges and faces that are open to the sky, as points whose up axis is the rock's normal.
			TArray<FTransform> Ledges, Faces; FRandomStream Thin(3); if (S->bSkins) for (const FPlaced& One : All) for (const auto& Skin : Pieces[One.Piece].Skin)
			{
				const FVector P = One.At.TransformPosition(Skin.Key); if (P.X < X0 || P.X > X1 || P.Y < Y0 || P.Y > Y1 || P.Z < H(P.X, P.Y) + 30) continue; const FVector N = One.At.TransformVectorNoScale(Skin.Value * One.At.GetScale3D().GetSignVector()); const bool bLedge = N.Z > .68; if (!bLedge && (FMath::Abs(N.Z) > .35 || Thin.FRand() > .35f)) continue;
				const FVector Test = bLedge ? P : P + N * 90; if (Test.Z < Tops.At(Test.X, Test.Y) - (bLedge ? 35 : 1e9)) continue; (bLedge ? Ledges : Faces).Emplace(FRotationMatrix::MakeFromZ(N).ToQuat(), P);
			}
			Emit(TEXT("Ledges"), Ledges.Num(), [&](int32 K, FPCGPoint& Point, UPCGMetadata*) { Point.Transform = Ledges[K]; }); Emit(TEXT("Faces"), Faces.Num(), [&](int32 K, FPCGPoint& Point, UPCGMetadata*) { Point.Transform = Faces[K]; });
			UE_LOG(LogWorldFormations, Display, TEXT("%d wall pieces (%d large, %d middle, %d small, %d dropped), %d tower pieces in %d groups, %d ledge points, %d face points"), WallCount, Counts[0], Counts[1], Counts[2], Dropped, All.Num() - WallCount, Groups, Ledges.Num(), Faces.Num());
			return true;
		}
	};
}

TArray<FPCGPinProperties> UPCGWorldPackFormationsSettings::OutputPinProperties() const { TArray<FPCGPinProperties> Pins; for (const TCHAR* Name : { TEXT("Rocks"), TEXT("Ledges"), TEXT("Faces") }) Pins.Emplace(FName(Name), EPCGDataType::Point); return Pins; }
FPCGElementPtr UPCGWorldPackFormationsSettings::CreateElement() const { return MakeShared<FFormationsElement>(); }
