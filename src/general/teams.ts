/**
 * Team names a question may use. US sides are "City|Nickname"; football clubs are "Name=other,names".
 * The first form is the name the scoreboard source files matches under.
 */
export type Pool = "nba" | "wnba" | "nfl" | "nhl" | "mlb" | "soccer";
export interface Team {
  name: string;
  pool: Pool;
  aliases: string[];
}

const US: Record<Exclude<Pool, "soccer">, string> = {
  nba: "Atlanta|Hawks,Boston|Celtics,Brooklyn|Nets,Charlotte|Hornets,Chicago|Bulls,Cleveland|Cavaliers,Dallas|Mavericks,Denver|Nuggets,Detroit|Pistons,Golden State|Warriors,Houston|Rockets,Indiana|Pacers,Los Angeles|Clippers,Los Angeles|Lakers,Memphis|Grizzlies,Miami|Heat,Milwaukee|Bucks,Minnesota|Timberwolves,New Orleans|Pelicans,New York|Knicks,Oklahoma City|Thunder,Orlando|Magic,Philadelphia|76ers,Phoenix|Suns,Portland|Trail Blazers,Sacramento|Kings,San Antonio|Spurs,Toronto|Raptors,Utah|Jazz,Washington|Wizards",
  wnba: "Atlanta|Dream,Chicago|Sky,Connecticut|Sun,Dallas|Wings,Golden State|Valkyries,Indiana|Fever,Las Vegas|Aces,Los Angeles|Sparks,Minnesota|Lynx,New York|Liberty,Phoenix|Mercury,Seattle|Storm,Washington|Mystics,Toronto|Tempo,Portland|Fire",
  nfl: "Arizona|Cardinals,Atlanta|Falcons,Baltimore|Ravens,Buffalo|Bills,Carolina|Panthers,Chicago|Bears,Cincinnati|Bengals,Cleveland|Browns,Dallas|Cowboys,Denver|Broncos,Detroit|Lions,Green Bay|Packers,Houston|Texans,Indianapolis|Colts,Jacksonville|Jaguars,Kansas City|Chiefs,Las Vegas|Raiders,Los Angeles|Chargers,Los Angeles|Rams,Miami|Dolphins,Minnesota|Vikings,New England|Patriots,New Orleans|Saints,New York|Giants,New York|Jets,Philadelphia|Eagles,Pittsburgh|Steelers,San Francisco|49ers,Seattle|Seahawks,Tampa Bay|Buccaneers,Tennessee|Titans,Washington|Commanders",
  nhl: "Anaheim|Ducks,Boston|Bruins,Buffalo|Sabres,Calgary|Flames,Carolina|Hurricanes,Chicago|Blackhawks,Colorado|Avalanche,Columbus|Blue Jackets,Dallas|Stars,Detroit|Red Wings,Edmonton|Oilers,Florida|Panthers,Los Angeles|Kings,Minnesota|Wild,Montreal|Canadiens,Nashville|Predators,New Jersey|Devils,New York|Islanders,New York|Rangers,Ottawa|Senators,Philadelphia|Flyers,Pittsburgh|Penguins,San Jose|Sharks,Seattle|Kraken,St. Louis|Blues,Tampa Bay|Lightning,Toronto|Maple Leafs,Utah|Mammoth,Vancouver|Canucks,Vegas|Golden Knights,Washington|Capitals,Winnipeg|Jets",
  mlb: "Arizona|Diamondbacks,Atlanta|Braves,Baltimore|Orioles,Boston|Red Sox,Chicago|Cubs,Chicago|White Sox,Cincinnati|Reds,Cleveland|Guardians,Colorado|Rockies,Detroit|Tigers,Houston|Astros,Kansas City|Royals,Los Angeles|Angels,Los Angeles|Dodgers,Miami|Marlins,Milwaukee|Brewers,Minnesota|Twins,New York|Mets,New York|Yankees,Philadelphia|Phillies,Pittsburgh|Pirates,San Diego|Padres,San Francisco|Giants,Seattle|Mariners,St. Louis|Cardinals,Tampa Bay|Rays,Texas|Rangers,Toronto|Blue Jays,Washington|Nationals",
};

const CLUBS = [
  // England
  "Arsenal,Aston Villa=Villa,Bournemouth=AFC Bournemouth,Brentford,Brighton and Hove Albion=Brighton & Hove Albion,Brighton,Burnley,Chelsea,Coventry City=Coventry,Crystal Palace,Everton,Fulham,Hull City=Hull,Ipswich Town=Ipswich,Leeds United=Leeds,Leicester City=Leicester,Liverpool,Manchester City=Man City,Manchester United=Man United,Man Utd,Newcastle United=Newcastle,Nottingham Forest=Nott'm Forest,Southampton,Sunderland,Tottenham Hotspur=Tottenham,Spurs,West Ham United=West Ham,Wolverhampton Wanderers=Wolves",
  // Spain
  "Deportivo Alaves=Alaves,Athletic Bilbao=Athletic Club,Atletico Madrid=Atletico,Barcelona=FC Barcelona,Barca,Celta Vigo=Celta,Deportivo de La Coruna=Deportivo La Coruna=Deportivo,Elche,Espanyol,Getafe,Girona,Levante,Malaga,Mallorca,Osasuna,Racing de Santander=Racing Santander=Racing,Rayo Vallecano=Rayo,Real Betis=Betis,Real Madrid,Real Oviedo=Oviedo,Real Sociedad,Sevilla,Valencia,Villarreal",
  // Italy
  "AC Milan=Milan,Atalanta,Bologna,Cagliari,Como,Cremonese,Fiorentina,Frosinone,Genoa,Inter Milan=Inter,Internazionale,Juventus,Lazio,Lecce,Monza,Napoli,Parma,Pisa,Roma=AS Roma,Sassuolo,Torino,Udinese,Venezia,Verona=Hellas Verona",
  // Germany
  "Augsburg,Bayer Leverkusen=Leverkusen,Bayern Munich=Bayern,Bayern Munchen,Borussia Dortmund=Dortmund,Borussia Monchengladbach=Monchengladbach,Gladbach,Eintracht Frankfurt=Frankfurt,Koln=FC Koln,Cologne,Heidenheim=FC Heidenheim,Freiburg=SC Freiburg,Hamburg=Hamburger SV,Hoffenheim=TSG Hoffenheim,Mainz=Mainz 05,RB Leipzig=Leipzig,Schalke 04=Schalke,St Pauli=St. Pauli,Stuttgart=VfB Stuttgart,Union Berlin,Werder Bremen=Bremen,Wolfsburg,Elversberg,Paderborn",
  // France
  "Angers,Auxerre,Brest,Le Havre,Le Mans,Lens,Lille,Lorient,Lyon=Olympique Lyonnais,Marseille,Metz,Monaco=AS Monaco,Nantes,Nice,Paris FC,Paris Saint-Germain=Paris SG,Paris St-Germain,PSG,Rennes,Strasbourg,Toulouse,Troyes",
  // other clubs met in European cups
  "Ajax,PSV Eindhoven=PSV,Feyenoord,Benfica,Porto=FC Porto,Sporting CP=Sporting Lisbon,Celtic,Rangers,Galatasaray,Fenerbahce,Club Brugge,Union Saint-Gilloise,Anderlecht,Olympiacos,Panathinaikos,Shakhtar Donetsk,Dynamo Kyiv,FC Copenhagen=Copenhagen,Slavia Prague,Sparta Prague,Red Bull Salzburg=Salzburg,Young Boys,Basel,Bodo/Glimt=Bodo Glimt",
  // MLS
  "Atlanta United,Austin FC,Charlotte FC,Chicago Fire,FC Cincinnati,Colorado Rapids,Columbus Crew,DC United=D.C. United,FC Dallas,Houston Dynamo,Inter Miami,LA Galaxy=Los Angeles Galaxy,Los Angeles FC=LAFC,Minnesota United,CF Montreal,Nashville SC,New England Revolution,New York City FC,New York Red Bulls,Orlando City,Philadelphia Union,Portland Timbers,Real Salt Lake,San Diego FC,San Jose Earthquakes,Seattle Sounders,Sporting Kansas City,St. Louis City,Toronto FC,Vancouver Whitecaps",
];

const SHORT: Record<string, string[]> = {
  "Philadelphia 76ers": ["Sixers"],
  "Portland Trail Blazers": ["Blazers"],
  "Cleveland Cavaliers": ["Cavs"],
  "Dallas Mavericks": ["Mavs"],
  "Minnesota Timberwolves": ["Wolves", "T-Wolves"],
  "Tampa Bay Buccaneers": ["Bucs"],
  "New England Patriots": ["Pats"],
  "Toronto Maple Leafs": ["Leafs"],
  "Montreal Canadiens": ["Habs"],
  "Los Angeles Clippers": ["LA Clippers"],
  "Los Angeles Lakers": ["LA Lakers"],
  "Los Angeles Kings": ["LA Kings"],
  "Los Angeles Rams": ["LA Rams"],
  "Los Angeles Chargers": ["LA Chargers"],
  "Los Angeles Dodgers": ["LA Dodgers"],
};

export const TEAMS: Team[] = [
  ...Object.entries(US).flatMap(([pool, list]) =>
    list.split(",").map((entry) => {
      const [city, nick] = entry.split("|") as [string, string];
      const name = `${city} ${nick}`;
      return { name, pool: pool as Pool, aliases: [name, nick, city, ...(SHORT[name] ?? [])] };
    }),
  ),
  // "Name=first,second" : a comma-separated piece with no capital-name of its own belongs to the club before it
  ...CLUBS.flatMap((line) => clubs(line)),
];

function clubs(line: string): Team[] {
  const extra = new Set(["Man Utd", "Spurs", "Barca", "Internazionale", "Bayern Munchen", "Cologne", "Gladbach", "Paris St-Germain", "PSG"]);
  const out: Team[] = [];
  for (const piece of line.split(",")) {
    if (extra.has(piece)) {
      out.at(-1)!.aliases.push(piece);
      continue;
    }
    const [name, ...others] = piece.split("=") as [string, ...string[]];
    out.push({ name, pool: "soccer", aliases: [name, ...others] });
  }
  return out;
}
