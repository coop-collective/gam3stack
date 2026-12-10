#include "Gam3CrowdSteeringMath.h"

#include <cassert>
#include <chrono>
#include <iostream>
#include <string_view>
#include <tuple>

using Gam3Crowd::FAgent;
using Gam3Crowd::FGrid;
using Gam3Crowd::FPoint;
using Gam3Crowd::FSettings;

class FRandom
{
public:
	double Unit()
	{
		State ^= State << 13;
		State ^= State >> 17;
		State ^= State << 5;
		return static_cast<double>(State) / 4294967296.0;
	}

private:
	std::uint32_t State = 42;
};

static std::vector<std::uint64_t> Actual(const FGrid& Grid, FAgent Subject, double Radius)
{
	std::vector<std::uint64_t> Ids;
	Grid.ForEachNeighbor(Subject, Radius,
		[&](FAgent Neighbor, FPoint, double) { Ids.push_back(Neighbor.Id); });
	return Ids;
}

static std::vector<std::uint64_t> BruteForce(const std::vector<FAgent>& Agents, FAgent Subject, double Radius, double CellSize)
{
	std::vector<FAgent> Neighbors;
	for (const FAgent Other : Agents)
	{
		const double Distance = std::hypot(Subject.Position.X - Other.Position.X, Subject.Position.Y - Other.Position.Y);
		if (Subject.Id != Other.Id && Distance < Radius) Neighbors.push_back(Other);
	}
	const auto Key = [CellSize](FAgent Agent)
	{
		return std::tuple(std::floor(Agent.Position.Y / CellSize), std::floor(Agent.Position.X / CellSize), Agent.Id);
	};
	std::sort(Neighbors.begin(), Neighbors.end(), [&](FAgent A, FAgent B) { return Key(A) < Key(B); });
	std::vector<std::uint64_t> Ids;
	for (const FAgent Neighbor : Neighbors) Ids.push_back(Neighbor.Id);
	return Ids;
}

static void TestGrid()
{
	std::vector<FAgent> Agents {
		{ 5, { 0, 0 } }, { 1, { 0, 0 } }, { 2, { -0.001, -0.001 } },
		{ 3, { -10, 0 } }, { 4, { 10, 0 } }, { 6, { -10.001, 0 } },
		{ 7, { 30, 40 } }, { 8, { -2000, -5000 } }, { 9, { 100000, 100000 } },
	};
	FRandom Random;
	for (std::uint64_t Id = 10; Id < 250; ++Id)
	{
		Agents.push_back({ Id, { Random.Unit() * 500 - 250, Random.Unit() * 500 - 250 } });
	}
	for (double CellSize : { 3.0, 10.0, 150.0 })
	{
		FGrid Forward(CellSize), Backward(CellSize);
		for (const FAgent Agent : Agents) Forward.Add(Agent);
		for (auto It = Agents.rbegin(); It != Agents.rend(); ++It) Backward.Add(*It);
		Forward.Sort();
		Backward.Sort();

		assert(Actual(Forward, Agents.front(), 0.002) == std::vector<std::uint64_t>({ 2, 1 }));
		for (const FAgent Agent : Agents)
		{
			for (double Radius : { 0.0, 0.002, 10.0, 10.001, 52.0, 200.0, 1000.0, 1000000.0 })
			{
				const auto Expected = BruteForce(Agents, Agent, Radius, CellSize);
				assert(Actual(Forward, Agent, Radius) == Expected);
				assert(Actual(Backward, Agent, Radius) == Expected);
			}
			const FPoint A = Gam3Crowd::Velocity(Forward, Agent, { 5, -18 }, {}, 1.0 / 60);
			const FPoint B = Gam3Crowd::Velocity(Backward, Agent, { 5, -18 }, {}, 1.0 / 60);
			assert(A.X == B.X && A.Y == B.Y);
		}
		Forward.Reset();
		Forward.Add(Agents.front());
		Forward.Sort();
		assert(Actual(Forward, Agents.front(), 1000000).empty());
	}
}

static void TestMovement()
{
	const FAgent Me { 1, { 0, 0 } };
	const FSettings Defaults;
	FGrid Grid;
	Grid.Add(Me);
	Grid.Sort();
	assert(Gam3Crowd::Velocity(Grid, Me, { 600, 0 }, Defaults, 1.0 / 60).X == 300);
	assert(Gam3Crowd::Velocity(Grid, Me, { 150, 0 }, Defaults, 1.0 / 60).X == 150);
	assert(Gam3Crowd::Velocity(Grid, Me, { 150, 0 }, Defaults, 2.0).X == 75);
	assert(Gam3Crowd::Velocity(Grid, Me, Me.Position, Defaults, 1.0 / 60).LengthSquared() == 0);
	assert(Gam3Crowd::Velocity(Grid, Me, { 600, 0 }, Defaults, 0).LengthSquared() == 0);

	const FAgent Overlapping { 2, Me.Position };
	Grid.Add(Overlapping);
	Grid.Sort();
	const FPoint A = Gam3Crowd::Velocity(Grid, Me, Me.Position, Defaults, 1.0 / 60);
	const FPoint B = Gam3Crowd::Velocity(Grid, Overlapping, Me.Position, Defaults, 1.0 / 60);
	assert(A.LengthSquared() == 120.0 * 120.0);
	assert(A.X == -B.X && A.Y == -B.Y);

	Grid.Reset();
	Grid.Add(Me);
	Grid.Add({ 2, { -75, 0 } });
	Grid.Add({ 3, { 150, 0 } }); // An agent exactly on the radius makes no contribution.
	Grid.Sort();
	const FPoint Apart = Gam3Crowd::Velocity(Grid, Me, Me.Position, Defaults, 1.0 / 60);
	assert(Apart.X == 60 && Apart.Y == 0);
	assert(Gam3Crowd::Velocity(Grid, Me, { 600, 0 }, Defaults, 1.0 / 60).X == 300);
}

static void Benchmark()
{
	using FClock = std::chrono::steady_clock;
	constexpr int Warmup = 5, Samples = 25;
	constexpr double Dt = 1.0 / 60;
	std::cout << "seed=42 agents/area=1 per 200x200 cm, dt=1/60 s, warmup=5, measured=25, units=ms\n";
	for (std::size_t Count : { 500, 5000, 50000, 100000 })
	{
		std::vector<FAgent> Agents;
		std::vector<FPoint> Goals;
		FRandom Random;
		FGrid Grid;
		const double HalfWidth = 100 * std::sqrt(static_cast<double>(Count));
		for (std::size_t I = 0; I < Count; ++I)
		{
			const FPoint At { (2 * Random.Unit() - 1) * HalfWidth, (2 * Random.Unit() - 1) * HalfWidth };
			Agents.push_back({ I + 1, At });
			Goals.push_back(At * -1);
		}
		std::vector<double> Elapsed;
		for (int Tick = 0; Tick < Warmup + Samples; ++Tick)
		{
			const auto Start = FClock::now();
			Grid.Reset();
			for (const FAgent Agent : Agents) Grid.Add(Agent);
			Grid.Sort();
			for (std::size_t I = 0; I < Count; ++I)
			{
				Agents[I].Position = Agents[I].Position + Gam3Crowd::Velocity(Grid, Agents[I], Goals[I], {}, Dt) * Dt;
			}
			const auto Finished = FClock::now();
			if (Tick >= Warmup) Elapsed.push_back(std::chrono::duration<double, std::milli>(Finished - Start).count());
		}
		std::sort(Elapsed.begin(), Elapsed.end());
		double Checksum = 0;
		for (const FAgent Agent : Agents) Checksum += Agent.Position.X + Agent.Position.Y;
		std::cout << "agents=" << Count << " median=" << Elapsed[Samples / 2]
			<< " p95=" << Elapsed[23] << " checksum=" << Checksum << '\n';
	}
}

int main(int ArgCount, char** Args)
{
	if (ArgCount > 1 && std::string_view(Args[1]) == "--benchmark")
	{
		Benchmark();
		return 0;
	}

	std::cerr << "crowd steering grid seed=42\n";
	TestGrid();
	TestMovement();
}
