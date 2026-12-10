// gam3stack crowd-steering kit. Your project owns this file: edit it freely.

#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace Gam3Crowd
{
	struct FPoint
	{
		double X = 0;
		double Y = 0;

		FPoint operator+(FPoint Other) const { return { X + Other.X, Y + Other.Y }; }
		FPoint operator-(FPoint Other) const { return { X - Other.X, Y - Other.Y }; }
		FPoint operator*(double Factor) const { return { X * Factor, Y * Factor }; }
		double LengthSquared() const { return X * X + Y * Y; }
		bool IsFinite() const { return std::isfinite(X) && std::isfinite(Y); }
	};

	struct FAgent
	{
		std::uint64_t Id;
		FPoint Position;
	};

	// IDs must be unique in the snapshot. Query order is cell Y, cell X, then ID.
	class FGrid
	{
	public:
		explicit FGrid(double InCellSize = 150) : CellSize(std::max(1.0, InCellSize)) {}

		void Reset() { Entries.clear(); }

		void Add(FAgent Agent)
		{
			if (Agent.Position.IsFinite())
			{
				Entries.push_back({ CellAt(Agent.Position), Agent });
			}
		}

		void Sort()
		{
			std::sort(Entries.begin(), Entries.end(), [](const FEntry& A, const FEntry& B)
			{
				if (A.Cell < B.Cell) return true;
				if (B.Cell < A.Cell) return false;
				return A.Agent.Id < B.Agent.Id;
			});
		}

		template<class FVisitor>
		void ForEachNeighbor(FAgent Subject, double Radius, FVisitor&& Visit) const
		{
			if (!(Radius > 0) || !Subject.Position.IsFinite()) return;
			const FPoint Reach { Radius, Radius };
			const FCell First = CellAt(Subject.Position - Reach);
			const FCell Last = CellAt(Subject.Position + Reach);
			const double RadiusSquared = Radius * Radius;
			auto Entry = LowerBound(Entries.begin(), First);
			while (Entry != Entries.end() && Entry->Cell.Y <= Last.Y)
			{
				if (Entry->Cell.X < First.X)
				{
					Entry = LowerBound(Entry, { First.X, Entry->Cell.Y });
					continue;
				}
				if (Entry->Cell.X > Last.X)
				{
					Entry = LowerBound(Entry, { First.X, Entry->Cell.Y + 1 });
					continue;
				}
				const FPoint Away = Subject.Position - Entry->Agent.Position;
				const double DistanceSquared = Away.LengthSquared();
				if (Entry->Agent.Id != Subject.Id && DistanceSquared < RadiusSquared)
				{
					Visit(Entry->Agent, Away, DistanceSquared);
				}
				++Entry;
			}
		}

	private:
		struct FCell
		{
			std::int64_t X;
			std::int64_t Y;

			bool operator<(FCell Other) const
			{
				return Y < Other.Y || (Y == Other.Y && X < Other.X);
			}
		};

		struct FEntry
		{
			FCell Cell;
			FAgent Agent;
		};

		using FIterator = std::vector<FEntry>::const_iterator;

		FIterator LowerBound(FIterator From, FCell Cell) const
		{
			return std::lower_bound(From, Entries.end(), Cell,
				[](const FEntry& Entry, FCell Key) { return Entry.Cell < Key; });
		}

		FCell CellAt(FPoint Position) const
		{
			const auto Axis = [this](double Value)
			{
				// Keep the signed conversion and the next-row lookup in range.
				constexpr double CellLimit = 0x1p62;
				return static_cast<std::int64_t>(std::clamp(std::floor(Value / CellSize), -CellLimit, CellLimit));
			};
			return { Axis(Position.X), Axis(Position.Y) };
		}

		double CellSize;
		std::vector<FEntry> Entries;
	};

	struct FSettings
	{
		double MaxSpeed = 300;
		double SlowRadius = 300;
		double SeparationRadius = 150;
		double SeparationSpeed = 120;
	};

	inline FPoint LimitLength(FPoint Value, double Limit)
	{
		const double LengthSquared = Value.LengthSquared();
		return LengthSquared > Limit * Limit ? Value * (Limit / std::sqrt(LengthSquared)) : Value;
	}

	inline FPoint OverlapDirection(std::uint64_t Subject, std::uint64_t Other)
	{
		// Pick the same axis for each pair and give the two agents opposite directions.
		const auto Low = std::min(Subject, Other);
		const auto High = std::max(Subject, Other);
		const auto Pair = (Low * 0x9e3779b97f4a7c15ULL) ^ (High * 0xbf58476d1ce4e5b9ULL);
		const double Sign = Subject < Other ? 1.0 : -1.0;
		constexpr FPoint Directions[] = { { 1, 0 }, { 0, 1 }, { -1, 0 }, { 0, -1 } };
		return Directions[Pair >> 62] * Sign;
	}

	inline FPoint Velocity(const FGrid& Grid, FAgent Subject, FPoint Goal, const FSettings& Settings, double Dt)
	{
		if (!(Dt > 0) || !(Settings.MaxSpeed > 0) || !Subject.Position.IsFinite()) return {};
		FPoint Arrival;
		const FPoint ToGoal = Goal - Subject.Position;
		const double Distance = std::sqrt(ToGoal.LengthSquared());
		if (Distance > 0 && std::isfinite(Distance))
		{
			const double Fraction = Settings.SlowRadius > 0 ? std::min(1.0, Distance / Settings.SlowRadius) : 1.0;
			const double Speed = std::min(Settings.MaxSpeed * Fraction, Distance / Dt);
			Arrival = ToGoal * (Speed / Distance);
		}

		FPoint Separation;
		if (Settings.SeparationSpeed > 0)
		{
			Grid.ForEachNeighbor(Subject, Settings.SeparationRadius, [&](FAgent Other, FPoint Away, double Squared)
			{
				if (Squared > 0)
				{
					const double D = std::sqrt(Squared);
					Separation = Separation + Away * ((1.0 - D / Settings.SeparationRadius) / D);
				}
				else
				{
					Separation = Separation + OverlapDirection(Subject.Id, Other.Id);
				}
			});
		}
		return LimitLength(Arrival + LimitLength(Separation, 1.0) * std::max(0.0, Settings.SeparationSpeed), Settings.MaxSpeed);
	}
}
