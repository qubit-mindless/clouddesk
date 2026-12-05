// Test dymny E2E: strona się ładuje i pokazuje wersję w stopce, a stan systemu (/status) widzi tylko administrator.
// Pełny scenariusz: #99.
const { test, expect } = require('@playwright/test')
const { testUser } = require('./helpers/env')

// Konto administratora z seeda – to samo hasło demo co konto testowe (TEST_USER_PASSWORD).
const ADMIN_EMAIL = process.env.TEST_ADMIN_EMAIL || 'admin@clouddesk.example'

test('strona startowa ładuje się i pokazuje wersję w stopce', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('app-version')).toBeVisible()
})

test('/status bez logowania przenosi na ekran logowania, a stopka nie pokazuje linku', async ({ page }) => {
  await page.goto('/status')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByTestId('app-version')).toBeVisible()
  await expect(page.getByTestId('footer-status')).toHaveCount(0)
})

test('administrator widzi /status ze stanem i wersją backendu zgodną z frontendem', async ({ page }) => {
  await page.goto('/login')
  await page.getByTestId('login-email').fill(ADMIN_EMAIL)
  await page.getByTestId('login-password').fill(testUser().password)
  await page.getByRole('button', { name: /zaloguj/i }).click()
  await page.getByTestId('footer-status').click({ timeout: 90_000 })
  await expect(page).toHaveURL(/\/status$/)
  await expect(page.getByTestId('status-summary')).toBeVisible({ timeout: 60_000 })
  // Ten sam commit co frontend – CD wdraża backend przed frontendem.
  const frontend = (await page.getByTestId('app-version').getAttribute('title')) ?? ''
  await expect(page.getByTestId('status-backend-commit')).toHaveText(frontend.slice(0, 7))
})
