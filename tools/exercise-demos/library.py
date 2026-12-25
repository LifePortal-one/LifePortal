"""Every exercise with a demo, by the catalogue's seed id."""
from exercises import Squat,Curl,PushUp,Plank,Pushdown,DipMachine,ALL as PILOT
from free import FREE
from stations import STATIONS
from moves import MOVES
ALL={**PILOT,'fedb:Barbell_Squat':Squat,'fedb:Dumbbell_Bicep_Curl':Curl,'fedb:Pushups':PushUp,'fedb:Plank':Plank,'fedb:Triceps_Pushdown':Pushdown,'fedb:Dip_Machine':DipMachine,**FREE,**STATIONS,**MOVES}
