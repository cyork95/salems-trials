# Legacy Roles — Town of Salem AI sim (retired browser build)

Source: `config.json` (`roleSets`) and `docs/game.js` (`ROLE_SETS`, `ROLES`,
night-action guidance, GM resolution order, win conditions) as committed in
`cyork95/tos-ai-sim` before the move to this repo. The `config.json` sets and
the `game.js` sets are identical. This file is the reference for what the old
build actually implemented; the v1 rebuild aligns its 7/9/11 compositions to
these sets.

## Role sets by player count

- **7:** Sheriff, Doctor, Investigator, Escort, Godfather, Mafioso, Jester
- **9:** Sheriff, Doctor, Investigator, Escort, Vigilante, Godfather, Mafioso, Consigliere, Jester
- **11:** Sheriff, Doctor, Investigator, Escort, Vigilante, Mayor, Godfather, Mafioso, Consigliere, Jester, Serial Killer

## Roles and abilities (as implemented)

- **Sheriff** (Town, night action): investigates one player per night. Result is "Suspicious" for Mafia, except the Godfather, who always returns "Not Suspicious".
- **Doctor** (Town, night action): heals one player per night, protecting them from kills. Cannot self-heal two nights in a row.
- **Investigator** (Town, night action): investigates one player per night and receives a list of possible roles (e.g. "Sheriff, Executioner, or Werewolf").
- **Escort** (Town, night action): roleblocks one player per night, cancelling their night action. Does not work on the Serial Killer (immune).
- **Vigilante** (Town, night action): may shoot one player at night. Killing a Town member gives guilt, and the Vigilante dies the next night. Absent from the 7-player set.
- **Mayor** (Town, no night action): may reveal as Mayor during the day. Absent from the 7- and 9-player sets.
- **Godfather** (Mafia, night action, killer): confirms the Mafia kill target each night; appears "Not Suspicious" to Sheriff investigations. If the Mafioso is roleblocked but the Godfather is not, the Godfather executes the kill.
- **Mafioso** (Mafia, night action, killer): executes the Godfather's target (chooses independently if the Godfather is dead).
- **Consigliere** (Mafia, night action): investigates one player per night and learns their exact role. Absent from the 7-player set.
- **Jester** (Neutral, no night action): wins by getting lynched by the town. A Jester lynch does not end the game.
- **Serial Killer** (Neutral, night action, killer, immune to roleblocking): kills whoever poses the most threat; wins by being the last player standing (outlasting all other threats once the Mafia are gone). Absent from the 7- and 9-player sets.

## Night resolution order (GM prompt)

1. Escort roleblock cancels the target's action. 2. Doctor heal protects the target from kills. 3. All kills fire simultaneously. 4. Heals cancel kills on protected targets. 5. Investigations resolve after kills.

## Win conditions (as implemented)

- Town wins when all Mafia and Serial Killers are dead. Mafia wins when Mafia equal or outnumber all non-Mafia living players (Jester excluded from neither count — parity is `livingMafia >= nonMafiaLiving` where non-Mafia excludes Mafia and Jester). Serial Killer wins alone once the Mafia are gone and no other killers live. Jester wins on being lynched without ending the game. No living players is a draw.
