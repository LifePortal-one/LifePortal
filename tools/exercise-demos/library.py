"""Every exercise with a demo, by the catalogue's seed id."""
from exercises import Squat,Curl,PushUp,Plank,Pushdown,DipMachine,ALL as PILOT
from free import FREE
from stations import STATIONS
from moves import MOVES
from variations import VARIATIONS
from variations2 import VARIATIONS2
from variations3 import VARIATIONS3
from variations4 import VARIATIONS4
from variations5 import VARIATIONS5
from variations6 import VARIATIONS6
from variations7 import VARIATIONS7
from variations8 import VARIATIONS8
from variations9 import VARIATIONS9
from variations10 import VARIATIONS10
from variations11 import VARIATIONS11
ALL={**PILOT,'fedb:Barbell_Squat':Squat,'fedb:Dumbbell_Bicep_Curl':Curl,'fedb:Pushups':PushUp,'fedb:Plank':Plank,'fedb:Triceps_Pushdown':Pushdown,'fedb:Dip_Machine':DipMachine,**FREE,**STATIONS,**MOVES,**VARIATIONS,**VARIATIONS2,**VARIATIONS3,**VARIATIONS4,**VARIATIONS5,**VARIATIONS6,**VARIATIONS7,**VARIATIONS8,**VARIATIONS9,**VARIATIONS10,**VARIATIONS11}
