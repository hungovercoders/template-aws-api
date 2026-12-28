Feature: Beers

  @operation:createBeer
  Scenario: A brewer adds a beer
    Given I am signed in as a brewer
    When I add a beer called "Hazy Days" at 5.2%
    Then the beer is created
