package com.community.app

import com.community.app.BackAction.Step
import org.junit.Assert.assertEquals
import org.junit.Test

class BackActionTest {
    @Test fun goesBackAPageWhileThereIsHistory() {
        assertEquals(Step.PAGE_BACK, BackAction.next(hasBrowser = true, canGoBack = true, fixedServer = true))
        assertEquals(Step.PAGE_BACK, BackAction.next(hasBrowser = true, canGoBack = true, fixedServer = false))
    }

    @Test fun genericAppReturnsToTheServerChoiceAtTheFirstPage() {
        assertEquals(Step.SERVER_SETUP, BackAction.next(hasBrowser = true, canGoBack = false, fixedServer = false))
    }

    @Test fun brandedAppLeavesAtTheFirstPage() {
        assertEquals(Step.SYSTEM, BackAction.next(hasBrowser = true, canGoBack = false, fixedServer = true))
    }

    @Test fun serverChoiceScreenLeavesTheApp() {
        assertEquals(Step.SYSTEM, BackAction.next(hasBrowser = false, canGoBack = false, fixedServer = false))
    }
}
