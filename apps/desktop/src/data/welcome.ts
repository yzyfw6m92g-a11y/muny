import { isMac } from "../platform";

/** The first-run sheet: it teaches the syntax by example. Every line here must work. */
export const WELCOME_NAME = "Welcome";

/** The welcome sheet with shortcuts written the way this platform writes them. */
export const welcomeSheet = () => WELCOME_SHEET.replaceAll("{MOD}", isMac ? "⌘" : "Ctrl+");

const WELCOME_SHEET = `# Welcome to ${__APP_NAME__}
// Type on the left, answers appear on the right. Click an answer to copy it.

# The basics
2 + 3 * 4
(1 + 2)(3 + 4)
2^10 / 4!
sqrt(16) + sin(30°)
5k + 2.5M

# Names, labels and totals
rent = $1450
Internet: $60
Power: $85
sum
prev * 12

# Projects: names can be several words
kitchen cabinets = $4,500
labor cost = 40 * $65
kitchen cabinets + labor cost

# Percentages
20% of 150
$80 - 15%
25 is what % of 200

# Units and money
5 km in miles
72 °F in °C
1.5 hours + 45 min
100 USD in EUR
10 AAPL + 5 MSFT in EUR
nvidia in GBP

# Dates and time zones
today + 3 weeks
days until 25 Dec
3pm in Tokyo

# Functions and equations
f(x) = 2x^2 + 3x - 5
f(4)
solve 2x + 3 = 11
pmt(400k, 6.5%, 30 years)

# Programmer
0xFF + 0b1010
255 in hex

# Plain English
// Turn on AI in Settings (it can run on this computer, free) and lines like this get an answer:
tip 18% on $64.50 split 3 ways

// Press {MOD}/ for every shortcut and {MOD}, for settings.
`;

/** The sheet from the build brief: the acceptance fixture. */
export const LISBON_NAME = "Trip to Lisbon";

export const LISBON_SHEET = `# Trip to Lisbon
flights = $420 * 2
hotel = 135 EUR * 4
food: 60 EUR * 5
sum in USD
// split three ways
prev / 3

20% of 150
$80 - 15%
25 is what % of 200
5 km in miles
72 °F in °C
1.5 hours + 45 min
today + 3 weeks
3pm in Tokyo
0xFF + 0b1010
255 in hex
sin(30°) + sqrt(16)

x = 12
y = x^2 / 3
f(x) = 2x^2 + 3x - 5
f(4)
solve 2x + 3 = 11
solve x^2 - 5x + 6 = 0

100 USD in EUR
1 BTC in USD
AAPL
10 AAPL + 5 MSFT in EUR
S&P 500

how much are 12 shares of nvidia in pounds
tip 18% on $64.50 split 3 ways
monthly payment on 400k at 6.5% over 30 years
`;
