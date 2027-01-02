//
//  HomeView.swift
//  Hunch
//
//  The home hub — the app's landing screen. Every mode is one clearly-labeled tap
//  away (no buried overflow menus), with the daily as the obvious hero. Built for
//  clarity: big targets, icon + label + one line each. Round state lives on the
//  view model, so entering a mode and returning Home never loses progress.
//

import SwiftUI

struct HomeView: View {
    @Environment(GameViewModel.self) private var game

    @State private var showDuel = false
    @State private var showArchive = false
    @State private var showStats = false
    @State private var showSettings = false
    @State private var showHowTo = false
    @State private var showPractice = false
    /// 3.6: today's race board.
    @State private var showBoard = false
    @State private var board = DailyBoard.shared

    private let cols = [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)]

    @Environment(\.colorScheme) private var scheme
    /// iPad (and a wide window): a wider column with bigger cards, text and
    /// Wick, so Home fills the screen instead of sitting in a phone-size strip.
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var wide: Bool { sizeClass == .regular }

    // The home follows system appearance: a light pastel mesh + dark ink in light
    // mode, a dark backdrop + light ink in dark mode.
    private var inkPrimary: Color {
        scheme == .dark ? Color(red: 0.95, green: 0.95, blue: 0.98) : Color(red: 0.15, green: 0.15, blue: 0.18)
    }
    private var inkSecondary: Color {
        scheme == .dark ? Color(red: 0.72, green: 0.72, blue: 0.78) : Color(red: 0.34, green: 0.34, blue: 0.40)
    }

    @ViewBuilder
    private var homeBackground: some View {
        if scheme == .dark {
            LinearGradient(
                colors: [Color(red: 0.06, green: 0.07, blue: 0.10), Color(red: 0.11, green: 0.10, blue: 0.15)],
                startPoint: .top, endPoint: .bottom
            )
            .ignoresSafeArea()
        } else {
            // Chromatic, always — Home does NOT track the round's warmth.
            //
            // 3.2 coupled this mesh to `game.bestScore` so the hub "warmed with
            // you". In practice a solved round (score 100) pulled every mesh
            // point up to 84% of the way to solved-green and the entire screen
            // flooded one hue — the mode cards, which are a 12% tint of their own
            // colour, were swallowed whole and Practice became
            // unreadable. Temperature belongs on the board, where a single
            // reading is the point; the hub is a front door and should look the
            // same every time you open it.
            AnimatedMeshBackground()
        }
    }

    var body: some View {
        let raceOpen = game.dailyIsOver
        NavigationStack {
            ZStack {
                homeBackground
                ScrollView {
                    VStack(spacing: wide ? HunchTheme.Spacing.xl : HunchTheme.Spacing.l) {
                        header
                        heroCard
                        // 3.3: three front doors. Daily (hero), Race, Practice.
                        // Dare is gone; Past puzzles steps down to a quieter
                        // row so Race gets the attention.
                        LazyVGrid(columns: cols, spacing: wide ? 18 : 12) {
                            modeCard(title: game.loc.duelRace, subtitle: raceOpen ? game.loc.homeRaceSub : game.loc.raceLocked,
                                     system: raceOpen ? "flag.checkered" : "lock.fill",
                                     color: HunchTheme.Palette.flame) { if game.raceUnlocked() { showDuel = true } }
                            modeCard(title: game.loc.practice, subtitle: game.loc.homePlayAnytime,
                                     system: "dice.fill", color: HunchTheme.Palette.solved) { showPractice = true }
                        }
                        boardButton
                        secondaryRow
                        utilityRow
                    }
                    .padding(HunchTheme.Spacing.l)
                    .frame(maxWidth: wide ? 840 : 640)
                    .frame(maxWidth: .infinity)
                }
            }
            .navigationTitle(KeeperView.name)
            .navigationBarTitleDisplayMode(.inline)
            .sheet(isPresented: $showDuel) { DuelView() }
            .sheet(isPresented: $showArchive) { ArchiveView() }
            .sheet(isPresented: $showStats) { StatsView() }
            .sheet(isPresented: $showSettings) { SettingsView() }
            .sheet(isPresented: $showHowTo) { HowToPlayView() }
            .sheet(isPresented: $showBoard) { DailyBoardView() }
            .confirmationDialog(game.loc.chooseDifficulty, isPresented: $showPractice, titleVisibility: .visible) {
                Button(game.loc.easy) { game.startPractice(tier: 2) }
                Button(game.loc.medium) { game.startPractice(tier: 3) }
                Button(game.loc.hard) { game.startPractice(tier: 4) }
            }
        }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: HunchTheme.Spacing.s) {
            Spacer()
            if game.streak > 0 {
                HunchChip(text: "\(game.streak)", systemImage: "flame.fill", color: HunchTheme.Palette.flame)
            }
        }
    }

    // MARK: Hero (today's puzzle)

    private var heroCard: some View {
        Button { Feedback.play(.selection); game.playDaily() } label: {
            HStack(spacing: HunchTheme.Spacing.m) {
                KeeperView(mood: .idle, size: wide ? 108 : 68, showcase: true)
                    .frame(width: wide ? 108 : 68)
                VStack(alignment: .leading, spacing: wide ? 4 : 2) {
                    Text(game.loc.dailyTitle(WordBank.dailyNumber()))
                        .font(wide ? Font.headline : Font.caption).foregroundStyle(HunchTheme.Palette.hot)
                    Text(game.loc.todaysPuzzle)
                        .font(wide ? Font.largeTitle.bold() : Font.title2.bold()).foregroundStyle(inkPrimary)
                    Text(game.loc.homeGuessWord)
                        .font(wide ? Font.title3 : Font.subheadline).foregroundStyle(inkSecondary)
                }
                Spacer(minLength: 0)
                Image(systemName: "play.circle.fill")
                    .font(.system(size: wide ? 68 : 44))
                    .foregroundStyle(HunchTheme.Palette.hot)
            }
            .padding(wide ? HunchTheme.Spacing.xl : HunchTheme.Spacing.l)
            .frame(maxWidth: .infinity)
            .background(HunchTheme.Palette.hot.opacity(0.12), in: RoundedRectangle(cornerRadius: HunchTheme.Radius.card))
            .overlay(RoundedRectangle(cornerRadius: HunchTheme.Radius.card)
                .strokeBorder(HunchTheme.Palette.hot.opacity(0.30), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    // MARK: Mode cards

    private func modeCard(title: String, subtitle: String, system: String,
                          color: Color, action: @escaping () -> Void) -> some View {
        Button { Feedback.play(.selection); action() } label: {
            VStack(alignment: .leading, spacing: wide ? 10 : 6) {
                Image(systemName: system).font(wide ? Font.largeTitle : Font.title2).foregroundStyle(color)
                Text(title).font(wide ? Font.title.bold() : Font.headline).foregroundStyle(color)
                    .fixedSize(horizontal: false, vertical: true)
                Text(subtitle).font(wide ? Font.title3 : Font.caption).foregroundStyle(inkSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, minHeight: wide ? 170 : 96, alignment: .topLeading)
            .padding(wide ? HunchTheme.Spacing.xl : HunchTheme.Spacing.l)
            .background(color.opacity(0.12), in: RoundedRectangle(cornerRadius: HunchTheme.Radius.card))
            .overlay(RoundedRectangle(cornerRadius: HunchTheme.Radius.card)
                .strokeBorder(color.opacity(0.28), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    // MARK: Race board (3.6)

    /// Full width under Race and Practice. Shows your place once you have one.
    private var boardButton: some View {
        let title: String = {
            if let me = board.myRow, let snap = board.snapshot, snap.n == WordBank.dailyNumber() {
                return game.loc.boardRankLine(me.rank, snap.total)
            }
            return game.loc.boardOpen
        }()
        return slimButton(title, system: "trophy.fill", color: HunchTheme.Palette.coin) { showBoard = true }
    }

    // MARK: Secondary row (Past puzzles)

    /// Full width, like the race board button above it.
    private var secondaryRow: some View {
        slimButton(game.loc.pastPuzzles, system: "clock.arrow.circlepath",
                   color: HunchTheme.Palette.cool) { showArchive = true }
    }

    private func slimButton(_ title: String, system: String, color: Color,
                            action: @escaping () -> Void) -> some View {
        Button { Feedback.play(.selection); action() } label: {
            HStack(spacing: HunchTheme.Spacing.s) {
                Image(systemName: system).font(wide ? Font.title2 : Font.subheadline).foregroundStyle(color)
                Text(title).font(wide ? Font.title2.weight(.semibold) : Font.subheadline.weight(.semibold)).foregroundStyle(inkPrimary)
                    .lineLimit(1).minimumScaleFactor(0.8)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, wide ? HunchTheme.Spacing.l : HunchTheme.Spacing.m)
            .padding(.vertical, wide ? HunchTheme.Spacing.l : HunchTheme.Spacing.m)
            .frame(maxWidth: .infinity)
            .background(color.opacity(0.12), in: RoundedRectangle(cornerRadius: HunchTheme.Radius.field))
            .overlay(RoundedRectangle(cornerRadius: HunchTheme.Radius.field)
                .strokeBorder(color.opacity(0.28), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    // MARK: Utility row

    private var utilityRow: some View {
        HStack(spacing: wide ? HunchTheme.Spacing.m : HunchTheme.Spacing.s) {
            utilityButton(game.loc.yourStats, system: "chart.bar.fill") { showStats = true }
            utilityButton(game.loc.howToPlay, system: "questionmark.circle.fill") { showHowTo = true }
            utilityButton(game.loc.settings, system: "gearshape.fill") { showSettings = true }
        }
    }

    private func utilityButton(_ title: String, system: String, action: @escaping () -> Void) -> some View {
        Button { Feedback.play(.selection); action() } label: {
            VStack(spacing: wide ? 8 : 4) {
                Image(systemName: system).font(wide ? Font.largeTitle : Font.title3).foregroundStyle(.secondary)
                Text(title).font(wide ? Font.title3 : Font.caption).foregroundStyle(.secondary)
                    .lineLimit(1).minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, wide ? HunchTheme.Spacing.xl : HunchTheme.Spacing.m)
            .hunchCard(radius: HunchTheme.Radius.field)
        }
        .buttonStyle(.plain)
    }
}

#Preview {
    HomeView().environment(GameViewModel())
}
