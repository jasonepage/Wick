//
//  DailyFirstTests.swift
//  HunchTests
//
//  3.9: racing opens once today's puzzle is solved or given up.
//

import Foundation
import Testing
@testable import Hunch

@MainActor
struct DailyFirstTests {

    private func isOver(savedDay: Int, solved: Bool, revealed: Bool, lang: String = "en") throws -> Bool {
        let name = "DailyFirstTests.\(UUID().uuidString)"
        let d = try #require(UserDefaults(suiteName: name))
        defer { d.removePersistentDomain(forName: name) }
        let json = """
        {"day":\(savedDay),"guesses":[],"questions":[],"solved":\(solved),"revealed":\(revealed),
         "hintsUsed":0,"freeQuestionsRemaining":0}
        """
        d.set(Data(json.utf8), forKey: "hunch.dailyState.\(lang)")
        return GameViewModel.savedDailyIsOver(day: 100, in: d)
    }

    @Test func opensOnceTheDailyIsOver() throws {
        #expect(try isOver(savedDay: 100, solved: true, revealed: false))
        #expect(try isOver(savedDay: 100, solved: false, revealed: true))
        #expect(try isOver(savedDay: 100, solved: true, revealed: false, lang: "es"))
    }

    @Test func staysLockedOtherwise() throws {
        #expect(try !isOver(savedDay: 100, solved: false, revealed: false))
        #expect(try !isOver(savedDay: 99, solved: true, revealed: false))
    }
}
