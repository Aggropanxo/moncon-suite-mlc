// ============================================================================
// CONTENIDO TÉCNICO DE LA BIBLIOTECA MONCON
// ----------------------------------------------------------------------------
// - ARTICLES: conceptos de consulta con bloques Básico / Intermedio / Avanzado.
// - GLOSSARY: términos de vibraciones explicados en lenguaje simple.
// - MACHINES: guía por tipo de equipo (fallas, puntos de medición, frecuencias).
// - KNOWLEDGE: fichas de fallas para el buscador técnico (qué es, máquinas,
//   señales, consejos de detección, análisis, recomendaciones y órbita).
// - orbitPoints(): calcula la trayectoria del centro del eje (órbita).
// ============================================================================

// ----------------------------------------------------------------------------
// CONCEPTOS: artículos de consulta. Cada bloque tiene un nivel:
//   basico (siempre visible), intermedio y avanzado (se activan con el selector).
// ----------------------------------------------------------------------------
export const LEVELS = ["basico", "intermedio", "avanzado"];

export const ARTICLES = [
  {
    id: "empieza-aqui",
    section: "Fundamentos",
    title: "¿Qué es la vibración y para qué sirve?",
    summary: "Idea general para quien recién empieza.",
    see: ["desbalanceo", "desalineacion", "soltura"],
    blocks: [
      { n: "basico", t: "p", v: "Toda máquina con partes que giran vibra. La vibración es el movimiento de vaivén que la máquina hace alrededor de su posición normal." },
      { n: "basico", t: "p", v: "Un analista no mira la vibración como un número aislado: la usa como un termómetro mecánico. Si cambia, algo cambió dentro de la máquina." },
      { n: "basico", t: "ul", v: ["Desbalance: una masa mal repartida en un rotor.", "Desalineación: ejes que no quedan en línea.", "Holgura: pernos o bases sueltos.", "Rodamientos: superficies que se dañan con el uso."] },
      { n: "basico", t: "tip", v: "Regla práctica: importa más la tendencia de las últimas mediciones que el valor de hoy." },
      { n: "intermedio", t: "p", v: "Cada causa deja una firma en frecuencia. Por eso la vibración sirve para diagnosticar y no sólo para detectar que algo anda mal." },
      { n: "avanzado", t: "p", v: "La vibración es la respuesta dinámica de un sistema con masa, rigidez y amortiguamiento a excitaciones internas o externas. La respuesta crece mucho cuando la frecuencia de excitación se acerca a una frecuencia natural." }
    ]
  },
  {
    id: "conceptos-basicos",
    section: "Fundamentos",
    title: "Amplitud, frecuencia y fase",
    summary: "Las tres magnitudes que describen cualquier vibración.",
    see: ["1x", "velocidad rms"],
    blocks: [
      { n: "basico", t: "p", v: "Amplitud: cuánto se mueve. Frecuencia: qué tan seguido se mueve. Fase: en qué momento se mueve, comparado con una marca de referencia." },
      { n: "basico", t: "ul", v: ["Amplitud alta suele significar mayor severidad.", "La frecuencia apunta al origen de la falla.", "La fase ayuda a separar fallas que se parecen."] },
      { n: "basico", t: "p", v: "Frecuencia en CPM (ciclos por minuto): se obtiene multiplicando los Hz por 60. Un motor de 1.800 RPM gira a 30 Hz, es decir 1.800 CPM." },
      { n: "intermedio", t: "p", v: "Unidades: desplazamiento (µm pico a pico) para bajas frecuencias y holguras; velocidad (mm/s RMS) para severidad global; aceleración (g) para altas frecuencias." },
      { n: "intermedio", t: "tip", v: "En una onda senoidal: RMS = pico dividido por raíz de 2, y pico a pico = 2 veces el pico." },
      { n: "avanzado", t: "p", v: "Para una frecuencia f: velocidad = desplazamiento × 2πf, y aceleración = velocidad × 2πf. Por eso la aceleración resalta las altas frecuencias y el desplazamiento las bajas." }
    ]
  },
  {
    id: "sensores-montaje",
    section: "Medición",
    title: "Sensores y montaje",
    summary: "Qué sensor usar y cómo montarlo para que la medición sea confiable.",
    see: ["sonda de proximidad", "montaje"],
    blocks: [
      { n: "basico", t: "p", v: "El acelerómetro es el sensor más común en planta. Se atornilla, pega o imanta sobre el rodamiento o la carcasa, y mide aceleración." },
      { n: "basico", t: "p", v: "La sonda de proximidad no toca el eje: mide la distancia al eje y de allí su movimiento. Se usa en turbinas y compresores con cojinetes lisos." },
      { n: "basico", t: "ul", v: ["Mide en cada apoyo.", "En tres direcciones: horizontal (H), vertical (V) y axial (A).", "Siempre con el mismo orden y el mismo punto."] },
      { n: "intermedio", t: "p", v: "El montaje define el rango útil. Perno o base magnética firme llegan a más frecuencia; imán plano o base adhesiva atenúan las altas. Un montaje flojo crea frecuencias falsas." },
      { n: "intermedio", t: "p", v: "Mide con el mismo sensor, el mismo punto, la misma carga y la misma dirección. Sin esa repetición no hay tendencia confiable." },
      { n: "avanzado", t: "p", v: "La resonancia del montaje debe quedar muy por encima del rango analizado; como regla práctica, al menos tres veces la frecuencia máxima de interés." },
      { n: "basico", t: "warn", v: "Errores frecuentes: sensor sobre pintura o superficie irregular, cable que se mueve y medir mientras la máquina cambia de velocidad." }
    ]
  },
  {
    id: "de-la-senal-al-espectro",
    section: "Análisis",
    title: "De la señal al espectro (FFT)",
    summary: "Cómo se transforma la señal en el gráfico que se analiza.",
    see: ["fft", "aliasing"],
    blocks: [
      { n: "basico", t: "p", v: "La vibración llega como una curva de amplitud contra tiempo. La FFT convierte esa curva en un espectro: amplitud contra frecuencia. Así se ve qué frecuencias están presentes." },
      { n: "intermedio", t: "p", v: "Resolución: Δf = 1 / T, con T el tiempo de registro en segundos. Con 4 segundos la resolución es 0,25 Hz (15 CPM)." },
      { n: "intermedio", t: "p", v: "Frecuencia máxima: el analizador debe muestrear con al menos 2,56 veces la frecuencia máxima de interés. Si no lo hace, aparece aliasing: componentes altas que se ven como bajas." },
      { n: "avanzado", t: "p", v: "Las ventanas (Hanning, Flat-top) reducen las fugas espectrales. Hanning es buena para ubicar picos de frecuencia; Flat-top sirve para medir la amplitud de un pico con precisión." },
      { n: "intermedio", t: "tip", v: "Promedia varias mediciones en espectros de planta para reducir el ruido aleatorio." },
      { n: "avanzado", t: "warn", v: "Con poco tiempo de registro, los picos de baja frecuencia quedan mal resueltos y pueden parecer varios picos juntos." }
    ]
  },
  {
    id: "leer-espectro",
    section: "Análisis",
    title: "Cómo leer un espectro",
    summary: "Ruta de lectura: del pico más alto a la causa probable.",
    see: ["1x", "armonico", "bandas laterales"],
    blocks: [
      { n: "basico", t: "p", v: "Primero encuentra el pico más alto. Luego compara su frecuencia con la velocidad de giro (1X). Si coincide, la falla está ligada al giro." },
      { n: "basico", t: "ul", v: ["1X: una vuelta del eje (desbalance, excentricidad).", "2X: dos veces por vuelta (desalineación, holguras).", "0,5X: medio giro (holgura, roce, película de aceite).", "Frecuencias no enteras: rodamientos, engranajes, correas."] },
      { n: "intermedio", t: "p", v: "Armónicos: múltiplos de un pico (2X, 3X, 4X). Muchos armónicos con amplitud decreciente sugieren holgura o contacto." },
      { n: "intermedio", t: "p", v: "Bandas laterales: picos a una distancia fija a cada lado de otro pico. Indican modulación, por ejemplo un defecto que gira a otra velocidad." },
      { n: "avanzado", t: "p", v: "Verifica que un pico siga al RPM con la relación de órdenes. Si no sigue, sospecha resonancia o una frecuencia fija (eléctrica o de paso de álabes)." },
      { n: "basico", t: "warn", v: "Nunca diagnostiques con un solo pico: confirma con dirección, fase o tendencia." }
    ]
  },
  {
    id: "severidad-normas",
    section: "Criterios",
    title: "Severidad y normas (ISO 10816 / 20816)",
    summary: "Zonas de severidad para decidir si una máquina está apta.",
    see: ["iso 20816", "velocidad rms"],
    blocks: [
      { n: "basico", t: "p", v: "Las normas dan zonas para la velocidad vibratoria global: A (recién puesta en servicio), B (apta para operación continua), C (no apta para operación prolongada) y D (daño)." },
      { n: "basico", t: "warn", v: "Los límites dependen del tipo de máquina, la potencia, la altura del eje y el montaje. No compares una bomba con un ventilador usando el mismo número sin revisar la norma." },
      { n: "intermedio", t: "p", v: "ISO 10816-3 y su sucesora ISO 20816-3 aplican a máquinas industriales de potencia mayor a 15 kW. Cada grupo tiene límites distintos de velocidad RMS para las zonas." },
      { n: "intermedio", t: "tip", v: "Usa la zona como primera referencia; el diagnóstico lo define el espectro, no sólo el valor global." },
      { n: "avanzado", t: "p", v: "Los límites se fijan por grupo de máquina (1 a 4) y por tipo de apoyo (rígido o flexible). La suite RUF/RUL los parametriza; confirma los valores de cada equipo con la norma vigente." }
    ]
  },
  {
    id: "rodamientos",
    section: "Fallas",
    title: "Rodamientos: frecuencias y envolvente",
    summary: "Cómo detectar un rodamiento dañado antes de que falle.",
    see: ["rodamiento", "envolvente"],
    blocks: [
      { n: "basico", t: "p", v: "Un rodamiento dañado genera golpes repetidos. Al principio son débiles y se confunden con el ruido de fondo." },
      { n: "basico", t: "ul", v: ["BPFO: defecto en la pista exterior.", "BPFI: defecto en la pista interior.", "BSF: defecto en un elemento rodante.", "FTF: defecto en la jaula."] },
      { n: "intermedio", t: "p", v: "Estas frecuencias dependen de la geometría del rodamiento y del RPM. La ficha «rodamiento» del buscador explica cómo calcularlas." },
      { n: "intermedio", t: "tip", v: "En etapas tempranas usa la envolvente: filtra una banda de 1 a 10 kHz y demodula la señal. En etapas avanzadas el espectro directo ya muestra las frecuencias." },
      { n: "avanzado", t: "p", v: "Etapas: 1, sólo visible con ultrasonido o envolvente; 2, aparecen las frecuencias de defecto; 3, armónicos y bandas laterales; 4, ruido de banda ancha, calor y riesgo de gripado." },
      { n: "basico", t: "warn", v: "La lubricación es la primera palanca: exceso o falta causan calor y acortan la vida. Revisa la temperatura junto con la vibración." }
    ]
  },
  {
    id: "fase-orbita",
    section: "Análisis",
    title: "Fase y órbita del eje",
    summary: "Dos herramientas para separar fallas que se parecen.",
    see: ["orbita", "oil whirl", "roce"],
    blocks: [
      { n: "basico", t: "p", v: "La fase compara la vibración con una marca de referencia (tacómetro). Ayuda a distinguir un desbalance de una holgura aunque la amplitud sea parecida." },
      { n: "intermedio", t: "p", v: "Órbita: con dos sondas a 90°, se dibuja el movimiento del centro del eje. Circular = desbalance; elipse = carga o desalineación; figura en 8 = desalineación angular; roseta o bucles = roce o holgura." },
      { n: "avanzado", t: "p", v: "En cojinetes lisos, una órbita que precesa a 0,42–0,48X indica oil whirl. La órbita también evalúa la holgura y la estabilidad de la película de aceite en turbinas y compresores." },
      { n: "intermedio", t: "tip", v: "Mide la fase en dos capturas seguidas: si cambia de forma errática, sospecha soltura." }
    ]
  },
  {
    id: "balanceo-alineacion",
    section: "Balanceo y alineación",
    title: "Balanceo y alineación de máquinas",
    summary: "Cuándo balancear, cuándo alinear y cómo verificar.",
    see: ["desbalanceo", "desalineacion"],
    blocks: [
      { n: "basico", t: "p", v: "Balancear es repartir la masa del rotor para que gire centrado. Alinear es poner los ejes acoplados en la misma línea." },
      { n: "intermedio", t: "p", v: "Balanceo estático (un plano), de par (dos planos) y dinámico (combinado). La calidad se especifica con grados G de ISO 21940-11; G6.3 es típico en ventiladores y bombas." },
      { n: "intermedio", t: "p", v: "Alineación con láser. Antes descarta pata coja y considera el crecimiento térmico del equipo caliente." },
      { n: "avanzado", t: "p", v: "Balanceo in situ por coeficientes de influencia: una medición inicial y dos corridas con masas de prueba en cada plano. Verifica siempre el residual final." },
      { n: "basico", t: "warn", v: "No balancees sin antes revisar rodamientos, pernos y acumulación de material en el rotor." }
    ]
  },
  {
    id: "termografia",
    section: "Complementarias",
    title: "Termografía para analistas de vibración",
    summary: "La temperatura como evidencia que confirma la vibración.",
    see: ["termografia", "delta t"],
    blocks: [
      { n: "basico", t: "p", v: "La cámara térmica muestra la temperatura de superficie. Un punto más caliente que sus pares indica fricción, pérdida de lubricación o una conexión eléctrica deficiente." },
      { n: "intermedio", t: "p", v: "Emisividad: las superficies brillantes reflejan y dan lecturas bajas. Usa una superficie pintada o cinta de emisividad conocida para medir bien." },
      { n: "intermedio", t: "p", v: "ΔT: diferencia entre el punto caliente y una referencia comparable (misma carga, misma fase). Interprétalo con el criterio de la norma aplicable." },
      { n: "avanzado", t: "p", v: "En conexiones eléctricas compara fases con la misma corriente: un ΔT sostenido en una fase con carga constante sugiere resistencia de contacto." },
      { n: "basico", t: "warn", v: "Seguridad: usa EPP y respeta las distancias de arco eléctrico al medir tableros." }
    ]
  },
  {
    id: "aceite",
    section: "Complementarias",
    title: "Análisis de aceite (lo básico)",
    summary: "Qué dice el aceite sobre el estado interno de la máquina.",
    see: ["lubricacion", "ISO 4406"],
    blocks: [
      { n: "basico", t: "p", v: "El aceite lleva el estado interno de la máquina: partículas de desgaste, agua, contaminación y degradación." },
      { n: "basico", t: "ul", v: ["Viscosidad: si baja o sube demasiado, el aceite pierde su función.", "Partículas metálicas: muchas indican desgaste activo.", "Agua: acelera la corrosión y la fatiga."] },
      { n: "intermedio", t: "p", v: "Limpieza ISO 4406: código de tres números que indica partículas mayores a 4, 6 y 14 micrones. Un número más bajo significa aceite más limpio." },
      { n: "avanzado", t: "p", v: "La ferrografía separa partículas grandes y pequeñas y revela el tipo de desgaste (deslizamiento, fatiga o corte). Combínala con la tendencia de vibración para decidir." }
    ]
  },
  {
    id: "tendencias-decision",
    section: "Criterios",
    title: "Tendencias, criterios y decisión",
    summary: "Cómo convertir mediciones en una decisión de intervención.",
    see: ["rul", "linea base"],
    blocks: [
      { n: "basico", t: "p", v: "Una sola medición dice poco. La tendencia (varias mediciones en el tiempo) indica si algo empeora y a qué velocidad." },
      { n: "intermedio", t: "p", v: "Línea base: la medición de un equipo sano en condiciones normales. Compara siempre contra esa línea base y con la misma condición de carga." },
      { n: "intermedio", t: "ul", v: ["Sube de forma estable: planifica la intervención.", "Sube rápido o pasa a una zona de peligro: prioriza.", "Sube junto con la temperatura: revisa lubricación y montaje."] },
      { n: "avanzado", t: "p", v: "RUL (vida remanente): con la tendencia se estima cuánto tiempo queda antes de llegar al límite. La suite lo calcula en RUF/RUL con los umbrales configurados." },
      { n: "intermedio", t: "tip", v: "Registra cada hallazgo con evidencia, severidad, acción, responsable y fecha de verificación en el módulo Hallazgos." }
    ]
  },
  {
    id: "errores-comunes",
    section: "Medición",
    title: "Errores comunes en la medición",
    summary: "Fallas de método que llevan a conclusiones equivocadas.",
    see: ["aliasing", "resonancia"],
    blocks: [
      { n: "basico", t: "ul", v: ["Sensor mal montado o pegado sobre pintura.", "Medir en una carga distinta a la de la medición anterior.", "Confundir una resonancia con una falla de la máquina.", "Mirar sólo el valor global sin revisar el espectro."] },
      { n: "intermedio", t: "p", v: "Cada punto debe medirse siempre en la misma dirección y en el mismo orden. Si cambias el orden, cambias la tendencia." },
      { n: "avanzado", t: "tip", v: "Antes de diagnosticar, verifica el RPM real con tacómetro. Muchos errores vienen de usar la velocidad nominal de placa." }
    ]
  },
  {
    id: "mapa-fallas",
    section: "Fallas",
    title: "Mapa de fallas mecánicas (resumen)",
    summary: "Qué falla mirar primero según el síntoma. Cada falla tiene su ficha en el buscador.",
    see: ["desbalanceo", "desalineacion", "soltura", "resonancia", "rodamiento", "engranajes"],
    blocks: [
      { n: "basico", t: "ul", v: ["1X radial alto y fase estable: desbalance.", "2X alto, sobre todo axial: desalineación.", "Armónicos múltiples y fase inestable: soltura.", "Pico que no sigue al RPM: resonancia.", "Frecuencias de rodamiento en la envolvente: defecto de rodamiento.", "Bandas laterales alrededor de la frecuencia de engrane: engranajes.", "Banda ancha con ruido de grava: cavitación en bombas."] },
      { n: "intermedio", t: "p", v: "El síntoma no es el diagnóstico: úsalo para elegir la ficha, luego confirma con otra evidencia." }
    ]
  }
];

export const GLOSSARY = [
  { term: "Amplitud", def: "Cuánto se mueve la máquina. Puede medirse como pico, pico a pico o RMS." },
  { term: "Aceleración", def: "Cambio de velocidad en el tiempo. Se mide en g o m/s² y resalta las altas frecuencias." },
  { term: "Aliasing", def: "Error que aparece cuando se muestrea con poca frecuencia: las componentes altas se ven como bajas." },
  { term: "Armónico", def: "Múltiplo de una frecuencia (2X, 3X...). Muchos armónicos suelen indicar holgura o contacto." },
  { term: "Balanceo", def: "Reparto de la masa de un rotor para que gire centrado." },
  { term: "Banda lateral", def: "Pico a una distancia fija a cada lado de otro pico, señal de modulación." },
  { term: "BPFO / BPFI / BSF / FTF", def: "Frecuencias de defecto de rodamiento: pista exterior, pista interior, elemento rodante y jaula." },
  { term: "CPM", def: "Ciclos por minuto. Hz × 60." },
  { term: "Desalineación", def: "Ejes acoplados que no están en la misma línea (paralela o angular)." },
  { term: "Desplazamiento", def: "Distancia que recorre la máquina en su vibración. Se mide en µm." },
  { term: "Envolvente", def: "Técnica que filtra una banda de alta frecuencia y demodula la señal para ver impactos de rodamiento." },
  { term: "Espectro", def: "Gráfico de amplitud contra frecuencia obtenido con la FFT." },
  { term: "Fase", def: "Posición temporal de la vibración respecto a una referencia de tacómetro." },
  { term: "FFT", def: "Transformada rápida de Fourier: convierte la señal en tiempo en un espectro en frecuencia." },
  { term: "Frecuencia natural", def: "Frecuencia a la que una estructura vibra libremente. Si coincide con una excitación, aparece resonancia." },
  { term: "GMF", def: "Frecuencia de engrane: número de dientes × 1X." },
  { term: "Grouting", def: "Mortero que fija la base de una máquina al piso. Si se deteriora, aparece soltura." },
  { term: "Holgura", def: "Juego excesivo entre piezas que deberían ajustar. Causa soltura y contacto." },
  { term: "ISO 10816 / ISO 20816", def: "Normas de severidad vibratoria para máquinas rotativas, con zonas A, B, C y D." },
  { term: "ISO 4406", def: "Código de limpieza del aceite: tres números que indican partículas por tamaño." },
  { term: "Línea base", def: "Medición de referencia de un equipo sano, contra la que se compara la tendencia." },
  { term: "Montaje", def: "Forma de fijar el sensor a la máquina. Define el rango de frecuencia confiable." },
  { term: "NPSH", def: "Presión disponible en la succión de una bomba. Si es baja, aparece cavitación." },
  { term: "Órbita", def: "Trayectoria del centro del eje medida con dos sondas a 90°." },
  { term: "Oil whirl", def: "Inestabilidad de la película de aceite en cojinetes lisos, con precesión a 0,42–0,48X." },
  { term: "Pata coja", def: "Pata de la máquina que no apoya bien. Distorsiona la alineación." },
  { term: "Pico a pico", def: "Diferencia entre el valor máximo positivo y el negativo de la onda. Igual a 2 veces el pico." },
  { term: "Resonancia", def: "Amplificación fuerte cuando una excitación coincide con una frecuencia natural." },
  { term: "RMS", def: "Valor eficaz de la onda. Para una senoide: RMS = pico ÷ raíz de 2." },
  { term: "RUL", def: "Vida útil remanente estimada a partir de la tendencia." },
  { term: "Run-up / coast-down", def: "Registro de vibración durante el arranque o la parada, para ver cómo cambia con la velocidad." },
  { term: "Sonda de proximidad", def: "Sensor sin contacto que mide la distancia al eje. Base de la órbita." },
  { term: "Subarmónico", def: "Frecuencia menor que 1X (0,5X, 0,42X). Aparece en holguras, roce u oil whirl." },
  { term: "Velocidad RMS", def: "Medida de severidad global en mm/s. Es la unidad de las normas ISO 10816/20816." },
  { term: "1X", def: "Frecuencia de giro del eje. Una vez por vuelta." },
  { term: "ΔT", def: "Diferencia de temperatura entre un punto caliente y una referencia comparable." }
];

export const MACHINES = [
  {
    key: "ventiladores",
    name: "Ventiladores",
    desc: "Mueven aire con un rotor de álabes. Son sensibles al depósito de polvo y material en los álabes, que genera desbalance.",
    faults: ["desbalanceo", "rodamiento", "soltura", "correas", "resonancia", "alabe-danado", "deposito-rotor", "paso-alabes"],
    measure: ["Apoyos del rotor (H, V, A)", "Base y estructura de soporte", "Transmisión por correa, si la hay"],
    freq: "Desbalance en 1X del ventilador. Paso de álabes = número de álabes × 1X.",
    tips: ["Revisa acumulación de polvo cada ruta.", "Una base liviana puede generar resonancia."]
  },
  {
    key: "bombas",
    name: "Bombas centrífugas y de pulpa",
    desc: "Impulsan líquidos. La cavitación y el desgaste del impulsor son sus fallas más típicas.",
    faults: ["cavitacion", "desalineacion", "rodamiento", "desbalanceo", "soltura", "desgaste de carcasa", "recirculacion", "impulsor-desgaste", "sello-mecanico"],
    measure: ["Apoyo del eje, lado acople y lado opuesto", "Carcasa de la bomba en la succión", "Base y motor"],
    freq: "Paso de álabes = número de álabes × 1X. La cavitación aparece como banda ancha.",
    tips: ["Escucha la bomba: ruido de grava indica cavitación.", "Revisa el NPSH disponible con el caudal real."]
  },
  {
    key: "motores",
    name: "Motores eléctricos",
    desc: "Accionan casi todos los equipos. Fallas típicas: rodamientos, desalineación con la carga y fallas eléctricas.",
    faults: ["desbalanceo", "desalineacion", "electrica", "rodamiento", "excentricidad", "barras-rotor", "entrehierro", "estator", "conexion-electrica", "vfd-armonicos", "pitting-electrico"],
    measure: ["Lado acople y lado opuesto (H, V, A)", "Carcasa de la caja de conexiones (térmica)"],
    freq: "Referencia 50 Hz: 1.500 RPM (25 Hz). Referencia 60 Hz: 1.800 RPM (30 Hz). 2×LF = 100 Hz o 120 Hz.",
    tips: ["Compara el espectro con y sin carga eléctrica.", "Una temperatura alta en un apoyo es hallazgo prioritario."]
  },
  {
    key: "reductores",
    name: "Reductores y cajas de engranajes",
    desc: "Reducen la velocidad y aumentan el torque. Sus fallas típicas son los dientes desgastados y los rodamientos de los ejes.",
    faults: ["engranajes", "rodamiento", "desalineacion", "desbalanceo", "diente-agrietado", "engranaje-excentrico", "corona-pinon", "lubricacion"],
    measure: ["Cada eje (entrada y salida)", "Carcasa cerca de la malla", "Aceite: muestra y temperatura"],
    freq: "GMF = dientes × 1X. Las bandas laterales se separan por la velocidad del eje con el defecto.",
    tips: ["Cuenta siempre los dientes para calcular la GMF correcta.", "Análisis de aceite complementa el espectro."]
  },
  {
    key: "poleas-correas",
    name: "Correas transportadoras, poleas y tambores",
    desc: "Incluye la polea de cola, el tambor magnético y los rodillos. Trabajan con cargas altas, polvo y humedad.",
    faults: ["correas", "rodamiento", "desbalanceo", "soltura", "roce", "empalme-faja", "rodillo-loco", "polea-excentrica", "cadena", "desvio de correa"],
    measure: ["Rodamientos de cada polea y rodillo", "Estructura del bastidor", "Motor y reductor de accionamiento"],
    freq: "Paso de correa = π × D × RPM ÷ (60 × L), con D y L en metros.",
    tips: ["Material pegado en el tambor causa desbalance.", "Revisa la tensión y la alineación de la correa."]
  },
  {
    key: "chancadores",
    name: "Chancadores",
    desc: "Reducen el tamaño de la roca con partes que trabajan con golpes. Por eso la soltura y la resonancia son frecuentes.",
    faults: ["soltura", "desbalanceo", "rodamiento", "resonancia", "desalineacion", "cimentacion", "chaveta", "desgaste-revestimiento", "grieta-soldadura"],
    measure: ["Eje excéntrico y sus apoyos", "Bastidor y base", "Motor y reductor"],
    freq: "Frecuencia de giro del eje excéntrico en 1X. Los golpes generan armónicos.",
    tips: ["Revisa pernos y bases antes de cualquier alineación.", "Los cambios de carga de roca cambian la firma."]
  },
  {
    key: "hpgr",
    name: "HPGR (prensas de rodillos de alta presión)",
    desc: "Comprimen el material entre dos rodillos a alta presión. Sus fallas típicas son los rodamientos de los rodillos y la soltura de la base.",
    faults: ["rodamiento", "soltura", "desalineacion", "engranajes", "desbalanceo", "desgaste-revestimiento", "cimentacion", "chaveta", "grieta-soldadura"],
    measure: ["Cada apoyo de rodillo (fijo y móvil)", "Bastidor", "Reductor de accionamiento"],
    freq: "1X de cada rodillo. GMF en el reductor de accionamiento.",
    tips: ["Compara la firma de ambos rodillos: una diferencia grande orienta la falla.", "La temperatura de los apoyos es clave."]
  },
  {
    key: "molinos",
    name: "Molinos (SAG y de bolas)",
    desc: "Muelen el mineral en un tambor grande con cargas altas. Son críticos por su tamaño y su accionamiento por corona y piñón.",
    faults: ["rodamiento", "engranajes", "soltura", "desalineacion", "corona-pinon", "diente-agrietado", "desgaste-revestimiento", "cimentacion", "lubricacion"],
    measure: ["Apoyos del tambor", "Piñón y corona (engrane)", "Reductor y motor"],
    freq: "GMF = dientes del piñón × 1X del piñón. Frecuencia de giro del tambor en 1X lento.",
    tips: ["Un 1X muy lento requiere registro largo para resolverlo bien.", "Coordina la medición con la parada operativa."]
  },
  {
    key: "turbinas-compresores",
    name: "Turbinas y compresores",
    desc: "Equipos de alta velocidad con cojinetes lisos o rodamientos de alta precisión. Son sensibles al roce y al oil whirl.",
    faults: ["oil whirl", "roce", "desbalanceo", "desalineacion", "resonancia", "surge", "paso-alabes", "reciprocante", "torsional", "cojinete-deslizamiento", "cojinete-empuje", "sello-mecanico", "crecimiento-termico", "compresor de tornillo"],
    measure: ["Sondas de proximidad X e Y en cada cojinete", "Carcasa y sellos", "Aceite de lubricación"],
    freq: "Oil whirl a 0,42–0,48X. Roce con subarmónicos y armónicos.",
    tips: ["La órbita es la herramienta principal en cojinetes lisos.", "Vigila la temperatura y viscosidad del aceite."]
  },
  {
    key: "zarandas",
    name: "Zarandas y harneros",
    desc: "Clasifican el material con movimiento vibratorio. Su vibración de trabajo es normal; la falla se detecta por cambios de patrón, asimetrías y ruidos.",
    faults: ["zaranda", "soltura", "rodamiento", "resonancia", "desbalanceo", "correas", "grieta-soldadura", "aisladores"],
    measure: ["Cada apoyo y resorte", "Ambos lados del bastidor", "Motor y transmisión"],
    freq: "Frecuencia de trabajo de la zaranda. Resortes y soltura generan armónicos y subarmónicos.",
    tips: ["Compara ambos lados y cada apoyo.", "Revisa resortes, pernos y mallas en cada parada."]
  },
  {
    key: "espesadores",
    name: "Espesadores y clarificadores",
    desc: "Separan sólidos por sedimentación con rastras de movimiento lento. Las fallas típicas son sobrecarga de torque, desalineación y desgaste de la tracción.",
    faults: ["rastras-espesador", "rodamiento", "desalineacion", "soltura", "lubricacion", "obstruccion"],
    measure: ["Puente y apoyo central", "Reductor y tracción", "Rastras y estructura"],
    freq: "Giro muy lento de las rastras (1X de baja frecuencia). El torque y la corriente son la referencia principal.",
    tips: ["Vigila el torque y la corriente de tracción.", "Revisa el nivel de lodos y la obstrucción."]
  },
  {
    key: "ciclones",
    name: "Ciclones y clasificadores",
    desc: "Separan por tamaño usando fuerza centrífuga. El desgaste del apex y del vortex finder cambia el corte granulométrico y la carga circulante.",
    faults: ["desgaste de ciclon", "obstruccion", "cavitacion", "sensor-montaje"],
    measure: ["Carcasa, apex y vortex finder", "Tubería de alimentación", "Instrumentación de presión"],
    freq: "No hay una firma rotativa dominante: manda la presión, el caudal y la granulometría.",
    tips: ["Mide espesores del apex y del vortex finder.", "Compara la clasificación con la línea base."]
  },
  {
    key: "flotacion",
    name: "Celdas de flotación",
    desc: "Separan mineral por diferencias de superficie con aire y reactivos. Las fallas típicas están en el agitador, el rotor, el estator y el sistema de aire.",
    faults: ["celda de flotacion", "rodamiento", "correas", "soltura", "desbalanceo", "lubricacion", "obstruccion"],
    measure: ["Agitador y sus apoyos", "Motor y transmisión", "Rotor, estator y difusores"],
    freq: "1X del agitador y frecuencia de paso de los álabes del rotor. La aireación se evalúa con presión y caudal.",
    tips: ["Revisa aire, nivel y dosificación.", "Inspecciona rotor y estator en cada parada."]
  }
];

// Órbitas: componentes armónicas (h), amplitud en X e Y (x, y) y fase en grados (px, py).
const CIRCLE = [{ h: 1, x: 1, y: 1, px: 0, py: 90 }];

export const KNOWLEDGE = [
  {
    key: 'desbalanceo',
    title: 'Desbalanceo',
    aliases: ['desbalanceo', 'desbalance', 'unbalance', 'unbalanced', 'balanceo', 'masa', '1x', 'desbalanceado'],
    category: 'Mecánica',
    simFault: 'unbalance',
    what: 'El centro de masa del rotor no coincide con su eje de giro. Al girar aparece una fuerza centrífuga F = m·e·ω² que crece con el cuadrado de la velocidad y actúa una vez por vuelta (1X).',
    machines: ['Ventiladores', 'Bombas centrífugas', 'Motores eléctricos', 'Poleas y tambores (polea de cola, tambor magnético)', 'Rodillos de correa', 'Ejes de chancadores y HPGR', 'Turbinas y reductores con ejes pesados'],
    signs: [
      '1X dominante en radial (horizontal y vertical).',
      'Fase estable y similar en ambos apoyos.',
      'Amplitud proporcional a la velocidad al cuadrado.',
      '2X y 3X bajos; axial bajo en desbalance estático.',
      'En órbita: forma circular.'
    ],
    tips: [
      'Mide siempre H y V en cada apoyo: el desbalance se ve con más fuerza en la dirección menos rígida.',
      'Compara 1X con 2X: si 1X domina por mucho, el desbalance es el primer sospechoso.',
      'Si hay rampa de velocidad, verifica que el 1X crezca con el cuadrado del RPM.',
      'Revisa acumulación de material (pulpa, polvo, pegado en álabes) y pérdida de masa (tapas o álabes faltantes).',
      'Desbalance par (axial alto con fase opuesta entre planos) no se corrige con una sola masa.'
    ],
    analysis: [
      'Confirma el RPM real y el 1X correspondiente.',
      'Revisa el espectro radial y la relación 1X/2X.',
      'Mide la fase en cada apoyo: diferencia pequeña indica desbalance estático.',
      'Descarta otras causas: excentricidad (1X axial), desalineación (2X alto), soltura (armónicos múltiples) y resonancia (el pico no sigue al RPM).',
      'Confirma con la órbita: forma circular a 1X.'
    ],
    recommendations: [
      'Limpia y revisa depósitos antes de balancear; un depósito no uniforme cambia la masa cada día.',
      'Verifica piezas faltantes o desgastadas (álabes, tapas, contrapesos).',
      'Balancea en sitio según ISO 21940-11: G6.3 es típico para ventiladores y bombas; confirma el grado con el fabricante.',
      'Revisa rodamientos y pernos del apoyo antes de dar por cerrado el balanceo.',
      'Registra el residual después de la corrección y compara la tendencia en las siguientes rutas.'
    ],
    orbit: {
      shape: 'Circular',
      description: 'La órbita es un círculo porque la componente 1X tiene la misma amplitud en X e Y y está desfasada 90°. Su radio crece con el desbalance.',
      components: CIRCLE,
      machines: ['Ventiladores', 'Bombas', 'Motores', 'Ejes de rotores rígidos']
    }
  },
  {
    key: 'desalineacion',
    title: 'Desalineación',
    aliases: ['desalineacion', 'desalineado', 'misalignment', 'alineacion', 'acople', 'coupling', 'offset', 'angular', 'paralela'],
    category: 'Mecánica',
    simFault: 'misalignment',
    what: 'Los ejes acoplados no son colineales. Puede ser paralela (desplazamiento radial, offset), angular (inclinación) o combinada. Genera fuerzas alternantes en el acople y en los apoyos.',
    machines: ['Motor–bomba', 'Motor–reductor', 'Reductor–chancador', 'Ventilador–motor', 'Cualquier equipo con acople flexible o rígido'],
    signs: [
      '2X radial alto, sobre todo en horizontal.',
      '2X axial alto (desalineación angular); en paralela el axial es menor.',
      'Diferencia de fase cercana a 180° entre lados del acople en axial.',
      'Temperatura elevada en un apoyo y desgaste de acople.',
      'En órbita: elíptica (paralela) o en figura 8 (angular).'
    ],
    tips: [
      'Mide axial además de radial: si el axial es mayor a la mitad del radial, sospecha desalineación angular.',
      'Verifica la temperatura de los apoyos del lado del acople: una diferencia sostenida apunta a desalineación.',
      'Revisa la pata coja antes de alinear; si no, la alineación no se mantiene.',
      'Observa el acople: polvo de goma, marcas o holgura en el cubo.'
    ],
    analysis: [
      'Confirma 2X y su relación con 1X.',
      'Compara el 2X radial H, V y el axial.',
      'Mide la fase entre lados del acople para ver si está cerca de 180°.',
      'Descarta soltura (armónicos múltiples) y desbalance (1X dominante).',
      'Confirma con órbita y tendencia tras la alineación.'
    ],
    recommendations: [
      'Alinea con láser en frío, considerando el crecimiento térmico del equipo.',
      'Corrige la pata coja con calzas antes de alinear.',
      'Revisa el estado del acople y reemplázalo si tiene holgura o desgaste.',
      'Verifica pernos de base y grouting; una base débil reproduce la desalineación.',
      'Mide de nuevo en 2X y temperatura después de la intervención.'
    ],
    orbit: {
      shape: 'Elíptica (paralela) o figura 8 (angular)',
      description: 'La órbita se alarga en la dirección del desplazamiento (paralela) o forma una figura en 8 cuando domina el componente 2X con inclinación (angular).',
      components: [
        { h: 1, x: 1, y: 0.2, px: 0, py: 0 },
        { h: 2, x: 0.2, y: 0.8, px: 0, py: 90 }
      ],
      machines: ['Motor–bomba', 'Motor–reductor', 'Reductor–chancador', 'Ventiladores con acople']
    }
  },
  {
    key: 'soltura',
    title: 'Soltura mecánica',
    aliases: ['soltura', 'holgura', 'looseness', 'flojo', 'pernos flojos', 'base suelta', 'pata coja', 'armonicos', 'subarmonico'],
    category: 'Mecánica',
    simFault: 'looseness',
    what: 'Uniones o montajes con holgura (pernos, base, cojinete, pata coja). La respuesta deja de ser lineal: aparecen armónicos de 1X y subarmónicos, y la fase se vuelve inestable.',
    machines: ['Chancadores y zarandas', 'Bombas sobre base débil', 'Motores con pernos flojos', 'Ventiladores con montaje deficiente', 'Equipos con grouting deteriorado'],
    signs: [
      'Armónicos múltiples de 1X (2X, 3X, 4X…) con amplitudes decrecientes.',
      'Subarmónicos (0,5X) en algunos casos.',
      'Fase inestable entre mediciones consecutivas.',
      'Órbita irregular, con bucles.'
    ],
    tips: [
      'Mide en la base y el apoyo: una vibración alta en la base y baja en la carcasa sugiere soltura del montaje.',
      'Aprieta con torque según especificación y vuelve a medir: si la firma baja, era soltura.',
      'Revisa las patas y el grouting con una palanca o inspección visual.',
      'Compara con el equipo en reposo y en operación.'
    ],
    analysis: [
      'Confirma los armónicos de 1X y su decrecimiento.',
      'Busca subarmónicos y verifica si aparecen con carga.',
      'Mide la fase en repetidas capturas para ver si es inestable.',
      'Descarta desbalance y desalineación con las reglas de orden y dirección.'
    ],
    recommendations: [
      'Reaprieta los pernos con torque y registra el valor.',
      'Corrige la base: grouting, refuerzos o cambio de placas.',
      'Revisa el apoyo: si el cojinete tiene holgura, reemplázalo.',
      'Corrige la pata coja antes de cualquier alineación.',
      'Verifica con una nueva medición la reducción de armónicos.'
    ],
    orbit: {
      shape: 'Irregular con bucles',
      description: 'La órbita es irregular porque la respuesta tiene varios armónicos con distinta fase. Los bucles aparecen al superponerse 1X, 2X y 3X.',
      components: [
        { h: 1, x: 1, y: 0.8, px: 0, py: 60 },
        { h: 2, x: 0.6, y: 0.5, px: 30, py: 120 },
        { h: 3, x: 0.3, y: 0.3, px: 60, py: 200 }
      ],
      machines: ['Chancadores', 'Zarandas', 'Bombas', 'Motores con base débil']
    }
  },
  {
    key: 'excentricidad',
    title: 'Excentricidad y eje doblado',
    aliases: ['excentricidad', 'eje doblado', 'bent shaft', 'eje torcido', 'bow', 'eccentricity', 'eje torcido'],
    category: 'Mecánica',
    simFault: null,
    what: 'El rotor o el eje tienen un desplazamiento geométrico respecto a su centro (excentricidad) o un doblado (eje torcido). Produce 1X, habitualmente con componente axial alta y fase estable.',
    machines: ['Motores eléctricos (excentricidad de entrehierro)', 'Ejes largos de bombas y ventiladores', 'Rotores de turbinas'],
    signs: [
      '1X axial alto en eje doblado.',
      '1X radial con fase estable.',
      'Diferencia de fase entre ambos extremos del eje cercana a 180°.',
      'La amplitud 1X no sigue la carga en motores con excentricidad eléctrica.'
    ],
    tips: [
      'Mide en ambos extremos del eje y compara la fase axial.',
      'Gira el eje o cambia la posición del rotor: si el 1X axial cambia de fase, es doblado.',
      'En motores, descarta excentricidad eléctrica midiendo la corriente en la misma condición.'
    ],
    analysis: [
      'Confirma el 1X y el RPM.',
      'Mide axial y radial en ambos apoyos.',
      'Compara fases en los extremos.',
      'Diferencia con desbalance: el desbalance es radial y no tiene componente axial alta.'
    ],
    recommendations: [
      'Verifica la rectitud del eje con indicador de cuadrante.',
      'Enderezar o reemplazar el eje si la excentricidad supera la tolerancia del fabricante.',
      'En motores, revisa cojinetes y entrehierro con el fabricante.'
    ],
    orbit: {
      shape: 'Elíptica',
      description: 'La órbita es elíptica a 1X; la forma depende de la rigidez de cada dirección y de la componente axial.',
      components: [{ h: 1, x: 1, y: 0.5, px: 0, py: 0 }],
      machines: ['Motores eléctricos', 'Ejes largos de bombas', 'Turbinas']
    }
  },
  {
    key: 'resonancia',
    title: 'Resonancia',
    aliases: ['resonancia', 'resonance', 'natural', 'frecuencia natural', 'estructura', 'modal'],
    category: 'Dinámica',
    simFault: 'resonance',
    what: 'Una frecuencia de excitación (por ejemplo, 1X o un armónico) coincide con una frecuencia natural de la estructura o del componente. La amplitud crece fuertemente porque la energía se acumula.',
    machines: ['Estructuras y soportes de motores pequeños', 'Tuberías vibrando por bombas', 'Bases elevadas', 'Ventiladores con estructura liviana'],
    signs: [
      'Pico de alta amplitud que no sigue al RPM al cambiar la velocidad.',
      'Amplitud máxima a una velocidad fija durante un run-up.',
      'Fase que cambia de forma brusca al cruzar la natural.',
      'Vibración muy alta en el soporte o la estructura, baja en el eje.'
    ],
    tips: [
      'Haz un run-up o coast-down: si el pico aparece a una velocidad fija, es resonancia.',
      'Compara la vibración del soporte con la del eje: una gran diferencia sugiere resonancia estructural.',
      'Un impacto de martillo sobre la estructura muestra la frecuencia natural.'
    ],
    analysis: [
      'Identifica la frecuencia del pico y su relación con el RPM.',
      'Haz un ensayo de impacto para obtener la natural.',
      'Revisa si la excitación (1X, 2X, paletas) cae cerca de la natural.',
      'Descarta desbalance, que sí sigue la ley de velocidad al cuadrado.'
    ],
    recommendations: [
      'Cambia la rigidez o la masa de la estructura para mover la natural.',
      'Opera fuera de una banda de ±20 % de la natural cuando sea posible.',
      'Agrega rigidizadores, refuerzos o amortiguamiento en la base.',
      'Revisa las conexiones de tuberías y elementos sueltos.'
    ],
    orbit: {
      shape: 'Elíptica amplificada',
      description: 'La órbita crece en amplitud cerca de la frecuencia natural y su forma se alarga en la dirección de la estructura menos rígida.',
      components: [{ h: 1, x: 1, y: 0.5, px: 0, py: 90 }],
      machines: ['Motores pequeños', 'Bombas sobre estructuras elevadas', 'Ventiladores livianos']
    }
  },
  {
    key: 'rodamiento',
    title: 'Rodamientos (pista exterior, interior, elemento y jaula)',
    aliases: ['rodamiento', 'bearing', 'bpfo', 'bpfi', 'bsf', 'ftf', 'pista', 'jaula', 'cojinete', 'envolvente', 'envelope', 'lubricacion'],
    category: 'Rodamientos',
    simFault: 'bearingOuter',
    what: 'Los defectos en pista exterior, pista interior, elementos rodantes o jaula producen impactos repetitivos a frecuencias propias (BPFO, BPFI, BSF, FTF), que dependen de la geometría del rodamiento y escalan con el RPM.',
    machines: ['Motores', 'Ventiladores', 'Bombas', 'Polea de cola', 'Rodillos de correa', 'Reductores', 'Prácticamente todas las máquinas rotativas'],
    signs: [
      'BPFO, BPFI, BSF o FTF y sus armónicos en la envolvente.',
      'Bandas laterales alrededor de BPFI a ±1X (defecto en pista interior).',
      'Piso de ruido de alta frecuencia que sube con el defecto.',
      'Temperatura creciente y pérdida de lubricante.'
    ],
    tips: [
      'Usa la envolvente (1 a 10 kHz) en la etapa temprana; el espectro directo puede no mostrar nada.',
      'Revisa la temperatura del apoyo en cada ruta: un aumento sostenido acompaña al defecto.',
      'Verifica cantidad, tipo y frecuencia de lubricación; el exceso también eleva la temperatura.',
      'Complementa con ultrasonido para etapas muy incipientes.'
    ],
    analysis: [
      'Calcula BPFO, BPFI, BSF y FTF con la geometría del rodamiento y el RPM.',
      'Busca esas frecuencias y sus armónicos en la envolvente.',
      'Confirma con bandas laterales y tendencia.',
      'Asigna la etapa según la tabla de cuatro etapas de la biblioteca.'
    ],
    recommendations: [
      'Lubrica según la especificación; corrige el método o la cantidad.',
      'Planifica el reemplazo según la etapa: etapa 1–2 con seguimiento; etapa 3 con intervención programada; etapa 4 con prioridad.',
      'Cuida la instalación: calzas, herramientas y limpieza del asiento.',
      'Revisa el eje y la alineación; un desalineamiento acorta la vida del rodamiento.'
    ],
    orbit: {
      shape: 'Irregular (poco útil)',
      description: 'La órbita no muestra una forma clara porque los impactos son de alta frecuencia. Para rodamientos conviene usar la envolvente, no la órbita.',
      components: [
        { h: 1, x: 0.4, y: 0.3, px: 0, py: 45 },
        { h: 4.7, x: 0.35, y: 0.35, px: 20, py: 70 }
      ],
      machines: ['Motores', 'Ventiladores', 'Bombas', 'Reductores']
    }
  },
  {
    key: 'oil-whirl',
    title: 'Oil whirl / oil whip',
    aliases: ['oil whirl', 'oil whip', 'oil', 'aceite', 'pelicula de aceite', 'cojinete liso', 'babbitt', '0.42x', '042x'],
    category: 'Lubricación',
    simFault: 'oilWhirl',
    what: 'Inestabilidad de la película de aceite en cojinetes lisos (deslizamiento). El eje gira sobre una película que induce un movimiento de precesión a 0,42–0,48X. Si se acerca a la frecuencia natural, puede derivar en oil whip, muy peligroso.',
    machines: ['Turbinas', 'Compresores grandes', 'Generadores', 'Ventiladores con cojinetes lisos', 'Ejes de gran diámetro con cojinetes de deslizamiento'],
    signs: [
      'Pico subsincrónico entre 0,42X y 0,48X.',
      'Amplitud que sube con la carga y la velocidad.',
      'Órbita precesando alrededor del centro.',
      'Cambio de frecuencia con el RPM (la relación se mantiene, la frecuencia no).'
    ],
    tips: [
      'Mide con sondas de proximidad: la órbita es la mejor evidencia.',
      'Revisa temperatura y viscosidad del aceite; una viscosidad baja favorece la inestabilidad.',
      'Compara el pico subsincrónico con el RPM en varios puntos de carga.'
    ],
    analysis: [
      'Confirma que el pico es subsincrónico y varía con el RPM.',
      'Revisa la órbita: precesión continua.',
      'Descarta roce, que también genera subarmónicos.',
      'Evalúa la relación con la frecuencia natural del rotor.'
    ],
    recommendations: [
      'Ajusta la holgura del cojinete y el precarga.',
      'Revisa la temperatura y viscosidad del aceite con el proveedor.',
      'Evalúa cojinetes de geometría que estabilicen la película (por ejemplo, de zapatas basculantes).',
      'Reduce la carga o la velocidad de operación si la amplitud crece peligrosamente.'
    ],
    orbit: {
      shape: 'Precesión (rosetas)',
      description: 'La órbita precesa alrededor del centro a una frecuencia cercana a 0,42–0,48X, formando un patrón de bucles.',
      components: [
        { h: 0.42, x: 1, y: 1, px: 0, py: 90 },
        { h: 1, x: 0.2, y: 0.2, px: 0, py: 0 }
      ],
      machines: ['Turbinas', 'Compresores', 'Generadores', 'Ventiladores con cojinetes lisos']
    }
  },
  {
    key: 'roce',
    title: 'Roce (rub)',
    aliases: ['roce', 'rub', 'rozamiento', 'contacto', 'rotor estator', 'holgura sello'],
    category: 'Mecánica',
    simFault: null,
    what: 'Contacto entre una parte rotativa y una estática (sello, laberinto, carcasa). Genera energía de banda ancha, armónicos y subarmónicos, y puede dañar el equipo con rapidez.',
    machines: ['Compresores', 'Turbinas', 'Ventiladores con holgura', 'Bombas con sellos', 'Equipos con holguras térmicas'],
    signs: [
      'Armónicos de 1X y subarmónicos (1/2X, 1/3X).',
      'Piso de ruido ancho que sube.',
      'Órbita en forma de roseta o con bucles.',
      'Cambios de firma con la temperatura y el arranque.'
    ],
    tips: [
      'Observa la firma durante el arranque y tras cambios de temperatura.',
      'Revisa el espectro con mayor resolución: los armónicos se ven mejor.',
      'Revisa la tendencia de la temperatura de la carcasa.'
    ],
    analysis: [
      'Identifica armónicos y subarmónicos.',
      'Relaciona el ruido ancho con el contacto.',
      'Confirma con órbita y temperatura.',
      'Descarta desbalance (sin armónicos múltiples) y soltura (fase más estable).'
    ],
    recommendations: [
      'Revisa las holguras de sello y laberinto con el fabricante.',
      'Inspecciona marcas de contacto en el rotor y en la carcasa.',
      'Corrige la alineación y el apoyo si la holgura se redujo por desplazamiento.',
      'Detén el equipo si la firma indica contacto activo con daño.'
    ],
    orbit: {
      shape: 'Roseta',
      description: 'La órbita forma una roseta con bucles porque el contacto introduce armónicos y subarmónicos con fase inestable.',
      components: [
        { h: 1, x: 1, y: 0.6, px: 0, py: 90 },
        { h: 0.5, x: 0.3, y: 0.3, px: 0, py: 0 },
        { h: 3, x: 0.4, y: 0.4, px: 0, py: 45 }
      ],
      machines: ['Compresores', 'Turbinas', 'Bombas con sellos']
    }
  },
  {
    key: 'engranajes',
    title: 'Engranajes',
    aliases: ['engranaje', 'engranajes', 'gear', 'gmf', 'diente', 'dientes', 'reductor', 'caja de engranajes', 'malla'],
    category: 'Engranajes',
    simFault: 'gear',
    what: 'La frecuencia de engrane (GMF) es el número de dientes multiplicado por el 1X del eje. Un defecto en los dientes genera bandas laterales separadas por la velocidad del eje con el defecto.',
    machines: ['Reductores', 'Cajas de engranajes', 'Chancadores con reductor', 'Molinos', 'Transmisiones de alta carga'],
    signs: [
      'GMF y 2×GMF con amplitudes altas.',
      'Bandas laterales a ±1X alrededor de la GMF.',
      'Armónicos de GMF con muchas bandas laterales cuando hay desgaste avanzado.',
      'Ruido audible y aumento de temperatura.'
    ],
    tips: [
      'Calcula GMF = dientes × 1X y búscala en el espectro.',
      'Las bandas laterales confirman la modulación por el eje con el defecto.',
      'Revisa aceite: partículas metálicas y viscosidad.',
      'Mide en el reductor y en los rodamientos de los ejes.'
    ],
    analysis: [
      'Confirma el número de dientes del piñón y la corona.',
      'Busca GMF y sus bandas laterales.',
      'Distingue el eje que modula según el espaciado de las bandas.',
      'Confirma con análisis de aceite.'
    ],
    recommendations: [
      'Inspecciona los dientes con boroscopio o revisión visual.',
      'Verifica la holgura (backlash) y la alineación del engrane.',
      'Cambia el aceite y el filtro según la especificación.',
      'Programa el reemplazo de piñón o corona si el desgaste supera el límite.'
    ],
    orbit: {
      shape: 'Irregular',
      description: 'La órbita no es útil para el engrane en sí, pero muestra modulación cuando el defecto es grande.',
      components: [
        { h: 1, x: 0.5, y: 0.4, px: 0, py: 70 },
        { h: 3.6, x: 0.3, y: 0.3, px: 10, py: 50 }
      ],
      machines: ['Reductores', 'Cajas de engranajes', 'Molinos']
    }
  },
  {
    key: 'correas',
    title: 'Correas y poleas',
    aliases: ['correa', 'correas', 'belt', 'polea', 'poleas', 'transmision', 'tension correa', 'paso de correa'],
    category: 'Transmisión',
    simFault: 'belt',
    what: 'Transmisión por correa con tensión incorrecta, poleas desalineadas o correas desgastadas. Cada correa genera una frecuencia de paso propia y las poleas generan su 1X.',
    machines: ['Ventiladores', 'Bombas', 'Zarandas', 'Compresores', 'Transportadores de correa con accionamiento por polea'],
    signs: [
      'Frecuencia de paso de correa y armónicos.',
      'Picos de 1X de las poleas.',
      'Modulación cuando una correa está dañada.',
      'Vibración aumentada con tensión incorrecta.'
    ],
    tips: [
      'Calcula la frecuencia de paso: f = π·D·RPM / (60·L), con D y L en metros.',
      'Mide en el motor y en el eje accionado.',
      'Revisa tensión y alineación de poleas con regla o láser.',
      'Observa polvo de caucho y brillo en las caras de la correa.'
    ],
    analysis: [
      'Calcula la frecuencia de paso de la correa.',
      'Busca el pico y sus armónicos en el espectro.',
      'Compara 1X de las poleas.',
      'Descarta desbalance y desalineación con H, V y axial.'
    ],
    recommendations: [
      'Ajusta la tensión según el fabricante.',
      'Alinea las poleas con láser o regla.',
      'Reemplaza el juego completo de correas de la misma marca y lote.',
      'Revisa los rodamientos de las poleas.'
    ],
    orbit: {
      shape: 'Elíptica con modulación',
      description: 'La órbita muestra una forma elíptica con modulación por la correa cuando el defecto es importante.',
      components: [
        { h: 1, x: 0.6, y: 0.4, px: 0, py: 45 },
        { h: 0.5, x: 0.2, y: 0.2, px: 0, py: 0 }
      ],
      machines: ['Ventiladores', 'Bombas', 'Zarandas']
    }
  },
  {
    key: 'electrica',
    title: 'Falla eléctrica (2×LF)',
    aliases: ['electrica', 'electrico', 'electrical', '2xlf', 'lf', 'motor electrico', 'barra de rotor', 'estator', 'entrehierro'],
    category: 'Eléctrica',
    simFault: 'electrical',
    what: 'Fuerzas electromagnéticas en motores y generadores. Aparece en 2×LF (dos veces la frecuencia de línea: 100 Hz en 50 Hz o 120 Hz en 60 Hz) y se origina en el rotor, el estator, el entrehierro o el desbalance de fases.',
    machines: ['Motores eléctricos', 'Generadores', 'Motores de bombas y ventiladores'],
    signs: [
      '2×LF y 4×LF en el espectro.',
      'Picos que cambian con la carga eléctrica.',
      'Bandas laterales alrededor de 1X o 2×LF en rotores con barras rotas.',
      'Desaparición de la firma al cortar la energía.'
    ],
    tips: [
      'Compara el espectro con y sin carga eléctrica.',
      'Usa análisis de corriente (MCSA) para confirmar barras rotas o excentricidad.',
      'Verifica la simetría de tensiones de fase.'
    ],
    analysis: [
      'Confirma la frecuencia de línea y el 2×LF.',
      'Mide la firma con carga y sin carga.',
      'Revisa las bandas laterales en rotor.',
      'Confirma con termografía de conexiones y devanados.'
    ],
    recommendations: [
      'Realiza pruebas eléctricas: resistencia de aislamiento, índice de polarización y MCSA.',
      'Revisa el entrehierro con el fabricante.',
      'Verifica la alimentación y el balance de fases.',
      'Planifica la reparación del rotor o estator según el resultado.'
    ],
    orbit: {
      shape: 'Elíptica a 2X',
      description: 'La órbita se vuelve elíptica a 2X porque la fuerza electromagnética actúa dos veces por ciclo de línea.',
      components: [{ h: 2, x: 0.6, y: 0.6, px: 0, py: 90 }],
      machines: ['Motores eléctricos', 'Generadores']
    }
  },
  {
    key: 'cavitacion',
    title: 'Cavitación',
    aliases: ['cavitacion', 'cavitation', 'bomba', 'bombas', 'npsh', 'pulpa', 'succion', 'bomba de pulpa'],
    category: 'Proceso',
    simFault: 'cavitation',
    what: 'Formación y colapso de burbujas de vapor en el fluido por baja presión de succión. El colapso produce impactos de banda ancha en el impulsor y la carcasa.',
    machines: ['Bombas centrífugas', 'Bombas de pulpa', 'Bombas de alimentación'],
    signs: [
      'Energía de banda ancha, sin picos discretos dominantes.',
      'Ruido tipo grava dentro de la bomba.',
      'Vibración que varía con el caudal y la succión.',
      'Caída de caudal y presión.'
    ],
    tips: [
      'Mide la presión de succión y compara con el NPSH disponible.',
      'Escucha la bomba: ruido de grava es el síntoma clave.',
      'Revisa el caudal: la cavitación cambia con el punto de operación.'
    ],
    analysis: [
      'Confirma banda ancha en el espectro.',
      'Relaciona la vibración con el caudal y la presión de succión.',
      'Descarta desbalance y desalineación (picos discretos).',
      'Confirma con el NPSH disponible y requerido.'
    ],
    recommendations: [
      'Reduce pérdidas en la succión: filtros, codos, válvulas.',
      'Aumenta el margen de NPSH.',
      'Revisa el impulsor por erosión y reemplázalo si está dañado.',
      'Evita operar la bomba fuera de su rango de caudal.'
    ],
    orbit: {
      shape: 'Irregular',
      description: 'La órbita es ruidosa porque la energía de cavitación es de banda ancha.',
      components: [
        { h: 1, x: 0.3, y: 0.3, px: 0, py: 60 },
        { h: 5, x: 0.25, y: 0.25, px: 15, py: 30 }
      ],
      machines: ['Bombas centrífugas', 'Bombas de pulpa']
    }
  },
{
    key: 'eje-agrietado',
    title: 'Eje agrietado (fatiga)',
    aliases: ['eje agrietado', 'cracked shaft', 'grieta en el eje', 'fisura', 'fatiga del eje', 'shaft crack', 'eje fisurado'],
    category: 'Mecánica',
    simFault: null,
    what: 'Grieta por fatiga en el eje, normalmente en un chavetero, un cambio de sección o un ajuste. El eje pierde rigidez y la firma cambia con la carga y la temperatura.',
    machines: ['Ventiladores', 'Bombas', 'Turbinas', 'Compresores', 'Ejes de reductores'],
    signs: [
      '1X y 2X que crecen con la carga; el 2X puede llegar a dominar.',
      'Fase que cambia lentamente entre mediciones consecutivas.',
      'Subarmónicos y ruido de banda ancha.',
      'La vibración baja al descargar el equipo.'
    ],
    tips: [
      'Sospecha si el eje tiene chaveteros, cambios de diámetro o historial de fatiga.',
      'Compara la firma a distintas cargas: una grieta responde a la carga.',
      'Inspecciona con tintas penetrantes o ultrasonido si hay acceso.'
    ],
    analysis: [
      'Confirma el crecimiento de 1X y 2X con la carga.',
      'Revisa la repetibilidad de la fase.',
      'Descarta desalineación y soltura.',
      'Confirma con inspección dimensional y END.'
    ],
    recommendations: [
      'Detén el equipo si el crecimiento es rápido.',
      'Inspecciona el eje con END y reemplázalo si hay grieta.',
      'Corrige concentradores de tensión y ajustes.'
    ],
    orbit: {
      shape: 'Inestable',
      description: 'La órbita puede volverse irregular o cambiar con la carga; no es diagnóstica por sí sola.',
      machines: ['Ventiladores', 'Bombas', 'Turbinas']
    }
  },
  {
    key: 'acoplamiento',
    title: 'Acoplamiento defectuoso',
    aliases: ['acoplamiento', 'acople', 'coupling', 'estrella', 'elastomero', 'gear coupling', 'acoplamiento de dientes', 'desgaste de acople', 'coupling wear'],
    category: 'Transmisión',
    simFault: 'misalignment',
    what: 'Desgaste, holgura o desalineación del acoplamiento. El elemento flexible transmite fuerzas axiales y de par que aparecen en 1X, 2X y en la frecuencia de los dientes del acoplamiento.',
    machines: ['Motores y bombas', 'Ventiladores', 'Reductores', 'Compresores', 'Turbinas'],
    signs: [
      '1X y 2X axiales y radiales.',
      'Frecuencia de engrane del acoplamiento si es de dientes.',
      'Juego angular o axial excesivo.',
      'Vibración que cambia al invertir el par.'
    ],
    tips: [
      'Mide axial en ambos lados del acoplamiento.',
      'Revisa el elemento flexible: grietas, desgaste y limaduras.',
      'Verifica la distancia entre ejes y el offset.'
    ],
    analysis: [
      'Confirma 1X y 2X y la fase entre lados.',
      'Compara con la firma de desalineación.',
      'Revisa el acoplamiento con el equipo detenido.',
      'Descarta desbalance.'
    ],
    recommendations: [
      'Reemplaza el elemento flexible y los pernos.',
      'Alinea con láser y respeta el gap.',
      'Verifica el torque y el tipo de acoplamiento.'
    ],
    orbit: {
      shape: 'Elíptica',
      description: 'La órbita suele ser elíptica y estable; la componente axial es la pista principal.',
      machines: ['Motores', 'Bombas', 'Ventiladores']
    }
  },
  {
    key: 'pata-coja',
    title: 'Pata coja (soft foot)',
    aliases: ['pata coja', 'soft foot', 'base deformada', 'apoyo', 'patas', 'shim', 'calce', 'distorsion de base'],
    category: 'Instalación',
    simFault: 'misalignment',
    what: 'Una pata de la máquina no apoya de forma uniforme. Al apretar los pernos, la carcasa se deforma y aparecen fuerzas internas de desalineación.',
    machines: ['Motores', 'Bombas', 'Ventiladores', 'Reductores', 'Compresores'],
    signs: [
      '1X y 2X que cambian al aflojar o apretar pernos.',
      'Vibración axial y radial en la pata afectada.',
      'Fase distinta entre patas.',
      'La vibración baja al colocar calces.'
    ],
    tips: [
      'Mide con reloj comparador en cada pata antes y después de apretar.',
      'Afloja un perno a la vez y observa la vibración.',
      'Revisa la planitud de la base y el estado del grouting.'
    ],
    analysis: [
      'Confirma el cambio de vibración al apretar pernos.',
      'Compara la fase entre patas.',
      'Descarta desalineación y soltura general.',
      'Verifica la planaridad con galgas.'
    ],
    recommendations: [
      'Corrige con calces o maquinado de la base.',
      'Reaprieta con torque y verifica la deformación.',
      'Revisa el grouting y los pernos de anclaje.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no diagnostica la pata coja; la evidencia está en la respuesta a los pernos y la fase.',
      machines: ['Motores', 'Bombas', 'Ventiladores']
    }
  },
  {
    key: 'cimentacion',
    title: 'Cimentación y grouting deteriorados',
    aliases: ['cimentacion', 'grouting', 'grout', 'base', 'anclaje', 'pernos de anclaje', 'fundacion', 'base floja', 'concrete'],
    category: 'Estructural',
    simFault: 'looseness',
    what: 'Deterioro del mortero de nivelación, la base o los pernos de anclaje. La máquina pierde rigidez y aparecen armónicos de soltura.',
    machines: ['Chancadores', 'Molinos', 'HPGR', 'Bombas', 'Ventiladores', 'Reductores'],
    signs: [
      'Armónicos de 1X y subarmónicos.',
      'Vibración alta en la base y baja en la carcasa.',
      'Fase inestable entre mediciones.',
      'Grietas o desprendimiento visible en la base.'
    ],
    tips: [
      'Inspecciona la base y el grouting con el equipo detenido.',
      'Mide en la base, el anclaje y la carcasa.',
      'Reaprieta pernos y compara la firma.'
    ],
    analysis: [
      'Confirma armónicos y fase inestable.',
      'Compara la vibración de base contra carcasa.',
      'Descarta soltura de componentes.',
      'Revisa el torque y el estado del concreto.'
    ],
    recommendations: [
      'Repara el grouting y la base.',
      'Reemplaza pernos o usa anclajes químicos.',
      'Verifica la nivelación después de la reparación.'
    ],
    orbit: {
      shape: 'Irregular',
      description: 'La órbita puede mostrar bucles por falta de rigidez, pero la evidencia principal está en la base.',
      machines: ['Chancadores', 'Molinos', 'Bombas']
    }
  },
  {
    key: 'chaveta',
    title: 'Chaveta y chavetero',
    aliases: ['chaveta', 'chavetero', 'key', 'keyway', 'cuña', 'desgaste de chaveta', 'key loose'],
    category: 'Mecánica',
    simFault: 'looseness',
    what: 'Holgura o desgaste entre el eje y el elemento montado (polea, engranaje, acoplamiento) por una chaveta floja o un chavetero dañado.',
    machines: ['Poleas', 'Engranajes', 'Acoplamientos', 'Ventiladores', 'Bombas'],
    signs: [
      '1X con armónicos y fase inestable.',
      'Vibración que cambia con la carga.',
      'Ruido de golpeteo.',
      'Marcas de desgaste en la chaveta.'
    ],
    tips: [
      'Revisa la chaveta y el chavetero con el equipo detenido.',
      'Compara la vibración antes y después de reapretar.',
      'Busca juego angular entre el eje y la polea.'
    ],
    analysis: [
      'Confirma armónicos y fase inestable.',
      'Descarta desbalance y desalineación.',
      'Inspecciona el ajuste y la chaveta.',
      'Verifica el torque del elemento.'
    ],
    recommendations: [
      'Reemplaza la chaveta y repara el chavetero.',
      'Usa un ajuste con interferencia según el fabricante.',
      'Verifica la concentricidad después del montaje.'
    ],
    orbit: {
      shape: 'Con bucles',
      description: 'La holgura produce bucles o irregularidades en la órbita, sobre todo al cambiar de carga.',
      machines: ['Poleas', 'Engranajes', 'Ventiladores']
    }
  },
  {
    key: 'cojinete-deslizamiento',
    title: 'Cojinete de deslizamiento desgastado',
    aliases: ['cojinete liso', 'journal bearing', 'babbitt', 'metal blanco', 'desgaste de cojinete', 'holgura de cojinete', 'cojinete de deslizamiento'],
    category: 'Lubricación',
    simFault: null,
    what: 'Desgaste o daño del metal antifricción (babbitt) en cojinetes lisos. Aumenta la holgura, baja la presión de aceite y puede desestabilizar la película.',
    machines: ['Turbinas', 'Compresores', 'Generadores', 'Ventiladores grandes', 'Molinos'],
    signs: [
      'Subarmónicos y 1X crecientes.',
      'Temperatura del cojinete alta.',
      'Presión de aceite baja o caudal irregular.',
      'Órbita más amplia y menos estable.'
    ],
    tips: [
      'Vigila temperatura y presión de aceite.',
      'Analiza la órbita con sondas de proximidad.',
      'Revisa el aceite: partículas de babbitt y viscosidad.'
    ],
    analysis: [
      'Confirma temperatura y presión.',
      'Revisa la órbita y los subarmónicos.',
      'Descarta oil whirl y roce.',
      'Inspecciona el cojinete en la próxima parada.'
    ],
    recommendations: [
      'Ajusta la holgura y reemplaza el cojinete.',
      'Corrige la lubricación y la limpieza del aceite.',
      'Verifica la alineación y la carga del cojinete.'
    ],
    orbit: {
      shape: 'Amplia e inestable',
      description: 'La órbita se agranda y pierde estabilidad; puede confundirse con oil whirl.',
      machines: ['Turbinas', 'Compresores', 'Generadores']
    }
  },
  {
    key: 'cojinete-empuje',
    title: 'Cojinete de empuje',
    aliases: ['cojinete de empuje', 'thrust bearing', 'empuje axial', 'kingsbury', 'cojinete axial', 'thrust'],
    category: 'Lubricación',
    simFault: null,
    what: 'Desgaste o sobrecarga del cojinete axial que soporta el empuje del rotor. Se manifiesta en vibración axial y temperatura.',
    machines: ['Turbinas', 'Compresores', 'Bombas de alta presión', 'Ventiladores axiales', 'Molinos'],
    signs: [
      '1X axial y armónicos.',
      'Temperatura alta del cojinete de empuje.',
      'Cambio de posición axial del rotor.',
      'Ruido y fricción.'
    ],
    tips: [
      'Mide axial en el cojinete de empuje.',
      'Vigila la temperatura y la presión de aceite.',
      'Revisa la posición axial del rotor.'
    ],
    analysis: [
      'Confirma la componente axial.',
      'Relaciona con carga y presión.',
      'Descarta desalineación axial.',
      'Inspecciona el cojinete.'
    ],
    recommendations: [
      'Revisa la carga axial y el balance de presiones.',
      'Corrige la lubricación y la refrigeración.',
      'Reemplaza las pastillas o el cojinete.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita radial no es la herramienta principal; la evidencia es axial y térmica.',
      machines: ['Turbinas', 'Compresores', 'Bombas']
    }
  },
  {
    key: 'lubricacion',
    title: 'Lubricación deficiente',
    aliases: ['lubricacion', 'lubricante', 'aceite', 'grasa', 'falta de aceite', 'exceso de grasa', 'starvation', 'contaminacion', 'viscosidad'],
    category: 'Lubricación',
    simFault: null,
    what: 'Cantidad, tipo o estado del lubricante incorrecto. La película no separa las superficies y aparecen fricción, temperatura y ruido de alta frecuencia.',
    machines: ['Motores', 'Bombas', 'Ventiladores', 'Reductores', 'Rodamientos en general'],
    signs: [
      'Ruido de alta frecuencia y banda ancha.',
      'Temperatura alta en el apoyo.',
      'Frecuencias de rodamiento incipientes.',
      'Grasa oscura, seca o con partículas.'
    ],
    tips: [
      'Revisa cantidad, tipo y frecuencia de lubricación.',
      'Compara la temperatura con la línea base.',
      'Analiza el aceite o la grasa.'
    ],
    analysis: [
      'Confirma temperatura y alta frecuencia.',
      'Descarta sobrecarga y desalineación.',
      'Revisa el estado del lubricante.',
      'Confirma con envolvente.'
    ],
    recommendations: [
      'Corrige la cantidad y el tipo de lubricante.',
      'Limpia el sistema y reemplaza el filtro.',
      'Ajusta la frecuencia según el fabricante.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es diagnóstica; la evidencia está en temperatura, alta frecuencia y estado del lubricante.',
      machines: ['Motores', 'Bombas', 'Ventiladores']
    }
  },
  {
    key: 'falso-brinelling',
    title: 'Falso brinelling',
    aliases: ['falso brinell', 'brinelling', 'brinell', 'marcas de indentacion', 'standby', 'transporte', 'false brinelling'],
    category: 'Rodamientos',
    simFault: null,
    what: 'Marcas de indentación en las pistas por vibración externa durante el transporte o por permanecer detenido con carga. Genera ruido y frecuencias de rodamiento.',
    machines: ['Motores en standby', 'Ventiladores', 'Bombas', 'Equipos transportados', 'Rodillos'],
    signs: [
      'Frecuencias de rodamiento que aparecen tras un periodo de reposo.',
      'Ruido al girar despacio.',
      'Vibración que aumenta con la velocidad.',
      'Huellas visibles en la pista.'
    ],
    tips: [
      'Relaciona la aparición con transporte, almacenamiento o standby.',
      'Gira el equipo periódicamente si queda en reposo.',
      'Usa envolvente para detectar etapas tempranas.'
    ],
    analysis: [
      'Confirma frecuencias de rodamiento.',
      'Revisa el historial de transporte y standby.',
      'Inspecciona la pista.'
    ],
    recommendations: [
      'Reemplaza el rodamiento si las marcas son profundas.',
      'Rota el eje periódicamente durante el standby.',
      'Aísla la vibración durante el transporte.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no distingue el falso brinelling; la evidencia está en la envolvente y la inspección.',
      machines: ['Motores', 'Ventiladores', 'Bombas']
    }
  },
  {
    key: 'pitting-electrico',
    title: 'Corrientes de eje y pitting eléctrico',
    aliases: ['pitting electrico', 'corrientes de eje', 'shaft current', 'edm', 'descarga electrica', 'fluting', 'rodamiento electrico', 'corriente de rodamiento'],
    category: 'Rodamientos',
    simFault: null,
    what: 'Corrientes que circulan por el eje y descargan en los rodamientos, produciendo picaduras, fluting y ruido de alta frecuencia.',
    machines: ['Motores con VFD', 'Generadores', 'Turbinas', 'Ventiladores', 'Bombas'],
    signs: [
      'Alta frecuencia y frecuencias de rodamiento.',
      'Fluting visible en la pista.',
      'Grasa oscura o carbonizada.',
      'La vibración aparece o empeora con el VFD.'
    ],
    tips: [
      'Revisa si el motor usa VFD y si tiene puesta a tierra de eje.',
      'Inspecciona la grasa y la pista.',
      'Mide tensión de eje si hay equipos disponibles.'
    ],
    analysis: [
      'Confirma alta frecuencia y frecuencias de rodamiento.',
      'Relaciona con el accionamiento VFD.',
      'Descarta lubricación y sobrecarga.',
      'Inspecciona el rodamiento.'
    ],
    recommendations: [
      'Instala escobilla o anillo de puesta a tierra.',
      'Usa rodamientos aislados.',
      'Revisa el cableado y el filtro del VFD.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es diagnóstica; la evidencia está en alta frecuencia, grasa y pista.',
      machines: ['Motores', 'Generadores', 'Ventiladores']
    }
  },
  {
    key: 'diente-agrietado',
    title: 'Diente de engranaje agrietado o roto',
    aliases: ['diente agrietado', 'diente roto', 'gear tooth crack', 'grieta en diente', 'falla de diente', 'tooth breakage'],
    category: 'Engranajes',
    simFault: 'gear',
    what: 'Grieta o rotura de un diente. Genera una modulación fuerte de la GMF con la frecuencia del eje y componentes de impacto.',
    machines: ['Reductores', 'Molinos', 'Chancadores', 'HPGR', 'Cajas de engranajes'],
    signs: [
      'GMF con bandas laterales amplias.',
      'Armónicos de GMF.',
      '1X del eje con el diente dañado.',
      'Ruido de golpeteo y temperatura.'
    ],
    tips: [
      'Cuenta los dientes y calcula la GMF.',
      'Analiza las bandas laterales: la separación es la velocidad del eje dañado.',
      'Revisa el aceite por partículas.'
    ],
    analysis: [
      'Confirma GMF y bandas laterales.',
      'Identifica el eje que modula.',
      'Descarta desalineación y excentricidad.',
      'Inspecciona con boroscopio.'
    ],
    recommendations: [
      'Reduce la carga hasta la inspección.',
      'Reemplaza el engranaje dañado.',
      'Revisa la lubricación y el backlash.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no diagnostica el diente; la evidencia está en la GMF y sus bandas laterales.',
      machines: ['Reductores', 'Molinos', 'Chancadores']
    }
  },
  {
    key: 'engranaje-excentrico',
    title: 'Excentricidad de engranaje',
    aliases: ['excentricidad de engranaje', 'gear eccentricity', 'engranaje excentrico', '1x de engranaje', 'runout de engranaje'],
    category: 'Engranajes',
    simFault: 'gear',
    what: 'El engranaje no gira concéntrico a su eje. Aparece 1X del eje del engranaje y modulación de la GMF.',
    machines: ['Reductores', 'Molinos', 'Chancadores', 'Cajas de engranajes'],
    signs: [
      '1X del eje del engranaje alto.',
      'Bandas laterales alrededor de la GMF.',
      'Modulación de la GMF a la frecuencia de giro.',
      'Ruido cíclico.'
    ],
    tips: [
      'Mide el runout del engranaje.',
      'Compara 1X del engranaje con la GMF.',
      'Revisa el ajuste y la concentricidad.'
    ],
    analysis: [
      'Confirma 1X del engranaje.',
      'Analiza las bandas laterales.',
      'Descarta desbalance y eje doblado.',
      'Mide runout.'
    ],
    recommendations: [
      'Corrige la concentricidad y el ajuste.',
      'Reemplaza el engranaje si el runout excede la tolerancia.',
      'Verifica la alineación del eje.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es la herramienta principal; la evidencia está en 1X y la modulación de la GMF.',
      machines: ['Reductores', 'Molinos']
    }
  },
  {
    key: 'cadena',
    title: 'Transmisión por cadena',
    aliases: ['cadena', 'chain', 'piñon de cadena', 'sprocket', 'paso de cadena', 'tension de cadena', 'desgaste de cadena'],
    category: 'Transmisión',
    simFault: null,
    what: 'Desgaste, tensión incorrecta o desalineación de una transmisión por cadena. Genera una frecuencia de paso de cadena y armónicos.',
    machines: ['Transportadores', 'Elevadores', 'Agitadores', 'Equipos auxiliares'],
    signs: [
      'Frecuencia de paso de cadena y armónicos.',
      '1X del piñón.',
      'Ruido de golpeteo.',
      'Vibración que cambia con la tensión.'
    ],
    tips: [
      'Calcula la frecuencia de paso con el número de dientes y el RPM.',
      'Revisa tensión y alineación.',
      'Busca desgaste en eslabones y piñones.'
    ],
    analysis: [
      'Confirma la frecuencia de paso.',
      'Compara 1X de los piñones.',
      'Descarta desbalance y desalineación.',
      'Inspecciona la cadena.'
    ],
    recommendations: [
      'Ajusta la tensión y alinea los piñones.',
      'Reemplaza la cadena y los piñones desgastados.',
      'Lubrica según el fabricante.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es diagnóstica; la evidencia está en la frecuencia de paso y la inspección.',
      machines: ['Transportadores', 'Elevadores']
    }
  },
  {
    key: 'polea-excentrica',
    title: 'Polea excéntrica o desalineada',
    aliases: ['polea excentrica', 'polea desalineada', 'pulley eccentric', 'runout de polea', 'polea descentrada', 'desalineacion de polea'],
    category: 'Transmisión',
    simFault: 'belt',
    what: 'Polea con excentricidad, runout o desalineación. Genera 1X de la polea, modulación de la frecuencia de correa y desgaste irregular.',
    machines: ['Ventiladores', 'Bombas', 'Zarandas', 'Compresores', 'Transportadores'],
    signs: [
      '1X de la polea alto.',
      'Modulación de la frecuencia de paso de correa.',
      'Desgaste desigual de la correa.',
      'Vibración axial.'
    ],
    tips: [
      'Mide el runout de la polea.',
      'Alinea con láser o regla.',
      'Revisa el ajuste y la chaveta.'
    ],
    analysis: [
      'Confirma 1X de la polea.',
      'Analiza la modulación.',
      'Descarta desbalance y desalineación de ejes.',
      'Mide runout.'
    ],
    recommendations: [
      'Corrige la concentricidad y la alineación.',
      'Reemplaza la polea si el runout excede la tolerancia.',
      'Revisa la chaveta y el torque.'
    ],
    orbit: {
      shape: 'Elíptica con modulación',
      description: 'La órbita puede mostrar modulación por la excentricidad de la polea.',
      machines: ['Ventiladores', 'Bombas']
    }
  },
  {
    key: 'sello-mecanico',
    title: 'Sello mecánico y laberinto',
    aliases: ['sello mecanico', 'sello', 'seal', 'laberinto', 'fuga', 'leak', 'empaquetadura', 'gland packing'],
    category: 'Mecánica',
    simFault: null,
    what: 'Desgaste o daño del sello mecánico, laberinto o empaquetadura. Puede generar roce, fuga y vibración axial.',
    machines: ['Bombas', 'Compresores', 'Turbinas', 'Agitadores'],
    signs: [
      'Vibración axial y ruido de roce.',
      'Fuga visible.',
      '1X, 2X y banda ancha.',
      'Temperatura alta en la zona del sello.'
    ],
    tips: [
      'Revisa fugas y temperatura.',
      'Inspecciona el sello en la parada.',
      'Verifica la presión y el caudal de sellado.'
    ],
    analysis: [
      'Confirma roce y axial.',
      'Descarta desalineación.',
      'Revisa el sistema de sellado.',
      'Inspecciona el sello.'
    ],
    recommendations: [
      'Reemplaza el sello y verifica el montaje.',
      'Corrige la presión de sellado.',
      'Alinea el eje.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es diagnóstica; la evidencia está en fuga, axial y temperatura.',
      machines: ['Bombas', 'Compresores']
    }
  },
  {
    key: 'torsional',
    title: 'Vibración torsional',
    aliases: ['torsional', 'torque pulsante', 'vibracion torsional', 'torsion', 'torque', 'pulsacion de par', 'motor diesel'],
    category: 'Dinámica',
    simFault: null,
    what: 'Oscilación del par y la velocidad angular del tren. No siempre se ve en el espectro radial; aparece en bandas laterales y en la corriente.',
    machines: ['Motores diésel', 'Compresores reciprocantes', 'Molinos', 'Chancadores', 'Trenes de accionamiento con VFD'],
    signs: [
      'Bandas laterales alrededor de 1X o GMF.',
      'Modulación de corriente y torque.',
      'Ruido y vibración en la transmisión.',
      'Fallas de ejes y acoplamientos.'
    ],
    tips: [
      'Analiza corriente y par, no solo vibración radial.',
      'Revisa la frecuencia natural torsional del tren.',
      'Evita operar cerca de resonancias torsionales.'
    ],
    analysis: [
      'Confirma bandas laterales y modulación.',
      'Relaciona con la frecuencia de excitación.',
      'Revisa el historial de fallas de ejes.',
      'Consulta el análisis torsional del fabricante.'
    ],
    recommendations: [
      'Ajusta el control del VFD o el amortiguador.',
      'Cambia la rigidez o la inercia del tren.',
      'Evita velocidades críticas.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita radial no muestra la torsión; se analiza con par, corriente y bandas laterales.',
      machines: ['Molinos', 'Chancadores', 'Compresores']
    }
  },
  {
    key: 'reciprocante',
    title: 'Máquinas reciprocantes',
    aliases: ['reciprocante', 'piston', 'compresor reciprocante', 'motor diesel', 'combustion', 'valvula', 'pulsacion de presion'],
    category: 'Reciprocante',
    simFault: null,
    what: 'Fuerzas de combustión, inercia y pulsos de presión en máquinas de pistón. La firma depende del número de cilindros y del ángulo de disparo.',
    machines: ['Compresores reciprocantes', 'Motores diésel', 'Bombas de pistón', 'Compresores de proceso'],
    signs: [
      '1X, 2X y armónicos de la frecuencia de disparo.',
      'Pulsos de presión y vibración en tuberías.',
      'Bandas laterales por variación de carga.',
      'Vibración torsional.'
    ],
    tips: [
      'Conoce el número de cilindros y el ángulo de disparo.',
      'Mide en carcasa, tuberías y apoyos.',
      'Revisa válvulas y presión de descarga.'
    ],
    analysis: [
      'Calcula la frecuencia de disparo.',
      'Compara cilindros y fases.',
      'Revisa pulsos de presión.',
      'Descarta desbalance y desalineación.'
    ],
    recommendations: [
      'Mantén válvulas y pistones.',
      'Instala amortiguadores de pulsación.',
      'Revisa el balanceo y la alineación.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita no es la herramienta principal; la evidencia está en la firma de disparo y la presión.',
      machines: ['Compresores', 'Motores diésel']
    }
  },
  {
    key: 'paso-alabes',
    title: 'Paso de álabes (BPF)',
    aliases: ['paso de alabes', 'blade pass', 'vane pass', 'bpf', 'alabes', 'impulsor', 'ventilador', 'frecuencia de alabes'],
    category: 'Proceso',
    simFault: null,
    what: 'Frecuencia de paso de álabes del ventilador o impulsor (número de álabes por 1X). Un aumento indica depósito, desgaste, obstrucción o interacción con la carcasa.',
    machines: ['Ventiladores', 'Bombas centrífugas', 'Compresores', 'Sopladores', 'Turbinas'],
    signs: [
      'Pico en BPF = número de álabes por 1X.',
      'Armónicos de BPF.',
      'Vibración que cambia con el caudal.',
      'Ruido tonal.'
    ],
    tips: [
      'Cuenta los álabes y calcula la BPF.',
      'Compara con la línea base a distintos caudales.',
      'Revisa depósito y holgura punta-carcasa.'
    ],
    analysis: [
      'Confirma la BPF y sus armónicos.',
      'Relaciona con caudal y carga.',
      'Descarta desbalance y resonancia.',
      'Inspecciona el impulsor.'
    ],
    recommendations: [
      'Limpia el impulsor y los álabes.',
      'Corrige la holgura punta-carcasa.',
      'Balancea si hay pérdida de masa.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es diagnóstica; la evidencia está en la BPF y su relación con el caudal.',
      machines: ['Ventiladores', 'Bombas', 'Compresores']
    }
  },
  {
    key: 'surge',
    title: 'Surge y rotating stall',
    aliases: ['surge', 'bombeo', 'stall', 'rotating stall', 'compresor', 'inestabilidad de flujo', 'pumping'],
    category: 'Proceso',
    simFault: null,
    what: 'Inestabilidad de flujo en compresores o ventiladores: el flujo se invierte cíclicamente (surge) o se separa en celdas que giran (rotating stall).',
    machines: ['Compresores centrífugos', 'Compresores axiales', 'Ventiladores', 'Sopladores'],
    signs: [
      'Vibración de baja frecuencia y gran amplitud.',
      'Ruido de bombeo y fluctuación de presión.',
      'Ciclos repetidos con el caudal.',
      'Temperatura y corriente oscilantes.'
    ],
    tips: [
      'Relaciona la vibración con el caudal y la presión.',
      'Revisa la curva del compresor y la válvula anti-surge.',
      'Observa la corriente y la presión.'
    ],
    analysis: [
      'Confirma la baja frecuencia y la oscilación.',
      'Relaciona con el punto de operación.',
      'Descarta fallas mecánicas.',
      'Revisa el control anti-surge.'
    ],
    recommendations: [
      'Ajusta la válvula anti-surge.',
      'Opera lejos del límite de bombeo.',
      'Revisa la limpieza y el desgaste del impulsor.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita no es diagnóstica; la evidencia está en presión, caudal y baja frecuencia.',
      machines: ['Compresores', 'Ventiladores']
    }
  },
  {
    key: 'recirculacion',
    title: 'Recirculación y vórtice en bombas',
    aliases: ['recirculacion', 'vortice', 'vortex', 'recirculation', 'bomba', 'succion', 'caudal bajo', 'flujo minimo'],
    category: 'Proceso',
    simFault: null,
    what: 'Recirculación interna en la succión o descarga de una bomba, típica a caudales bajos. Genera ruido y vibración de banda ancha sin cavitación franca.',
    machines: ['Bombas centrífugas', 'Bombas de pulpa', 'Bombas de alimentación'],
    signs: [
      'Banda ancha y ruido en la succión.',
      'Vibración que aumenta al reducir el caudal.',
      'Fluctuación de presión.',
      'Desgaste del impulsor.'
    ],
    tips: [
      'Opera dentro del rango recomendado.',
      'Revisa el caudal mínimo y la válvula de recirculación.',
      'Compara con la curva de la bomba.'
    ],
    analysis: [
      'Relaciona la vibración con el caudal.',
      'Descarta cavitación con NPSH.',
      'Revisa la recirculación y el impulsor.'
    ],
    recommendations: [
      'Abre la recirculación mínima.',
      'Ajusta el punto de operación.',
      'Revisa el impulsor y la carcasa.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es diagnóstica; la evidencia está en caudal, presión y banda ancha.',
      machines: ['Bombas centrífugas', 'Bombas de pulpa']
    }
  },
  {
    key: 'impulsor-desgaste',
    title: 'Desgaste de impulsor',
    aliases: ['desgaste de impulsor', 'impeller wear', 'erosion', 'desgaste de bomba', 'impulsor', 'alabes desgastados'],
    category: 'Proceso',
    simFault: null,
    what: 'Erosión o desgaste del impulsor por pulpa abrasiva. Cambia el balance hidráulico y puede generar desbalanceo y pérdida de eficiencia.',
    machines: ['Bombas de pulpa', 'Bombas centrífugas', 'Bombas de lodo'],
    signs: [
      '1X y BPF que cambian con el desgaste.',
      'Pérdida de caudal y presión.',
      'Vibración de banda ancha.',
      'Desgaste visible en álabes.'
    ],
    tips: [
      'Sigue la curva de la bomba.',
      'Revisa el impulsor en cada mantenimiento.',
      'Compara la firma con la línea base.'
    ],
    analysis: [
      'Relaciona con caudal y presión.',
      'Confirma 1X y BPF.',
      'Descarta cavitación y recirculación.',
      'Inspecciona el impulsor.'
    ],
    recommendations: [
      'Reemplaza o recubre el impulsor.',
      'Ajusta la holgura.',
      'Balancea el conjunto.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es diagnóstica; la evidencia está en la curva de la bomba y la inspección.',
      machines: ['Bombas de pulpa', 'Bombas centrífugas']
    }
  },
  {
    key: 'barras-rotor',
    title: 'Barras de rotor rotas',
    aliases: ['barra de rotor', 'barras rotas', 'broken rotor bar', 'jaula de ardilla', 'rotor', 'motor jaula', 'mcsa'],
    category: 'Eléctrica',
    simFault: 'electrical',
    what: 'Barras o anillos de la jaula de ardilla agrietados. Generan bandas laterales alrededor de 1X separadas por el deslizamiento y modulación de corriente.',
    machines: ['Motores de inducción', 'Generadores', 'Motores de bombas y ventiladores'],
    signs: [
      'Bandas laterales a 1X ± 2sf.',
      'Modulación de corriente y par.',
      '2×LF y armónicos.',
      'Vibración que cambia con la carga.'
    ],
    tips: [
      'Usa MCSA para confirmar.',
      'Compara con carga y sin carga.',
      'Revisa el historial de arranques.'
    ],
    analysis: [
      'Confirma bandas laterales y deslizamiento.',
      'Mide corriente por fase.',
      'Descarta excentricidad y desbalance.',
      'Consulta el ensayo de rotor.'
    ],
    recommendations: [
      'Repara o reemplaza el rotor.',
      'Revisa arranques y carga.',
      'Verifica la calidad de la alimentación.'
    ],
    orbit: {
      shape: 'Elíptica a 2X',
      description: 'La órbita puede mostrar 2X, pero la evidencia principal es eléctrica y de corriente.',
      machines: ['Motores', 'Generadores']
    }
  },
  {
    key: 'entrehierro',
    title: 'Excentricidad de entrehierro',
    aliases: ['entrehierro', 'air gap', 'excentricidad de entrehierro', 'air gap eccentricity', 'motor', 'estator', 'rotor excentrico'],
    category: 'Eléctrica',
    simFault: 'electrical',
    what: 'Entrehierro desigual por excentricidad del rotor o del estator. Aparece 2×LF, bandas laterales y fuerzas radiales desbalanceadas.',
    machines: ['Motores', 'Generadores', 'Motores de bombas y ventiladores'],
    signs: [
      '2×LF y 4×LF altos.',
      'Bandas laterales alrededor de 1X.',
      'Vibración que cambia con la carga.',
      'Ruido electromagnético.'
    ],
    tips: [
      'Mide con el rotor en varias posiciones.',
      'Compara con y sin carga.',
      'Usa MCSA y prueba de entrehierro.'
    ],
    analysis: [
      'Confirma 2×LF y bandas laterales.',
      'Relaciona con la carga.',
      'Descarta falla de rodamientos.',
      'Mide el entrehierro.'
    ],
    recommendations: [
      'Corrige la concentricidad del rotor o estator.',
      'Revisa los cojinetes.',
      'Ajusta la alineación.'
    ],
    orbit: {
      shape: 'Elíptica a 2X',
      description: 'La órbita puede ser elíptica por la fuerza radial, pero la confirmación es eléctrica.',
      machines: ['Motores', 'Generadores']
    }
  },
  {
    key: 'vfd-armonicos',
    title: 'Armónicos y VFD',
    aliases: ['vfd', 'variador', 'armonicos', 'inverter', 'drive', 'frecuencia de conmutacion', 'pwm', 'electrica variable'],
    category: 'Eléctrica',
    simFault: 'electrical',
    what: 'Armónicos y frecuencias de conmutación del variador de frecuencia. Pueden excitar resonancias y generar vibración o ruido eléctrico.',
    machines: ['Motores con VFD', 'Ventiladores', 'Bombas', 'Compresores', 'Transportadores'],
    signs: [
      'Picos en frecuencias de conmutación y armónicos.',
      'Vibración que cambia con la velocidad.',
      'Ruido eléctrico audible.',
      'Resonancias al cruzar velocidades.'
    ],
    tips: [
      'Revisa la frecuencia de conmutación del VFD.',
      'Haz run-up para detectar resonancias.',
      'Compara con el motor en línea directa.'
    ],
    analysis: [
      'Confirma las frecuencias del VFD.',
      'Relaciona con la velocidad.',
      'Descarta fallas mecánicas.',
      'Revisa el filtro y el cableado.'
    ],
    recommendations: [
      'Ajusta la frecuencia de conmutación.',
      'Instala filtros o reactancias.',
      'Evita velocidades críticas.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es diagnóstica; la evidencia está en las frecuencias del variador y la respuesta al cambio de velocidad.',
      machines: ['Motores', 'Ventiladores', 'Bombas']
    }
  },
  {
    key: 'conexion-electrica',
    title: 'Conexión eléctrica floja',
    aliases: ['conexion floja', 'terminal', 'bornera', 'contacto electrico', 'resistencia de contacto', 'calentamiento', 'fase'],
    category: 'Eléctrica',
    simFault: 'electrical',
    what: 'Conexiones flojas o resistencia de contacto desigual. Generan calentamiento, desbalance de fases y vibración electromagnética.',
    machines: ['Motores', 'Tableros', 'Generadores', 'Bombas', 'Ventiladores'],
    signs: [
      '2×LF y desbalance de corriente.',
      'Calentamiento localizado.',
      'Vibración que cambia con la carga.',
      'Olor a quemado.'
    ],
    tips: [
      'Usa termografía en tableros y borneras.',
      'Mide corriente por fase.',
      'Reaprieta con torque.'
    ],
    analysis: [
      'Confirma desbalance de corriente.',
      'Revisa temperatura.',
      'Descarta falla del motor.',
      'Inspecciona conexiones.'
    ],
    recommendations: [
      'Reaprieta y limpia contactos.',
      'Reemplaza terminales dañados.',
      'Equilibra cargas.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita no es diagnóstica; la evidencia está en corriente, temperatura y termografía.',
      machines: ['Motores', 'Tableros']
    }
  },
  {
    key: 'tuberia',
    title: 'Vibración de tubería y estructura',
    aliases: ['tuberia', 'piping', 'estructura', 'soporte', 'resonancia de tuberia', 'vibracion estructural', 'pipe vibration'],
    category: 'Estructural',
    simFault: 'resonance',
    what: 'Tuberías o estructuras que vibran por excitación del equipo o del flujo. La frecuencia puede coincidir con una natural y amplificarse.',
    machines: ['Bombas', 'Compresores', 'Ventiladores', 'Tuberías de proceso', 'Soportes'],
    signs: [
      'Vibración alta en tubería o soporte, baja en el eje.',
      'Pico que no sigue al RPM.',
      'Ruido estructural.',
      'Fatiga en soldaduras.'
    ],
    tips: [
      'Mide en la tubería y en el equipo.',
      'Haz ensayo de impacto.',
      'Revisa soportes y amortiguadores.'
    ],
    analysis: [
      'Confirma la frecuencia y la natural.',
      'Compara equipo contra estructura.',
      'Descarta desbalance.',
      'Revisa el flujo.'
    ],
    recommendations: [
      'Agrega soportes o amortiguadores.',
      'Cambia la masa o la rigidez.',
      'Corrige el flujo o la excitación.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita del eje no es diagnóstica; la evidencia está en la estructura.',
      machines: ['Bombas', 'Compresores', 'Ventiladores']
    }
  },
  {
    key: 'sensor-montaje',
    title: 'Montaje del sensor',
    aliases: ['sensor', 'montaje', 'acelerometro', 'mal montaje', 'base magnetica', 'cable', 'medicion', 'instrumentacion', 'falso pico'],
    category: 'Instrumentación',
    simFault: null,
    what: 'Sensor mal montado, cable suelto o base resonante. Genera picos falsos, ruido y falta de repetibilidad.',
    machines: ['Todas las máquinas', 'Rutas de monitoreo'],
    signs: [
      'Picos que no se repiten.',
      'Alta frecuencia anómala.',
      'Diferencia al mover el cable.',
      'Mediciones distintas en el mismo punto.'
    ],
    tips: [
      'Revisa el montaje y la superficie.',
      'Mueve el cable y observa.',
      'Usa el mismo punto y orientación.'
    ],
    analysis: [
      'Repite la medición.',
      'Compara con otro sensor.',
      'Revisa la base y el cable.',
      'Descarta la falla de máquina.'
    ],
    recommendations: [
      'Corrige el montaje y la superficie.',
      'Fija el cable.',
      'Calibra el sensor.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'No aplica: es un problema de medición, no de la máquina.',
      machines: ['Rutas de monitoreo']
    }
  },
  {
    key: 'alabe-danado',
    title: 'Álabe dañado o con depósito',
    aliases: ['alabe danado', 'alabe roto', 'alabe agrietado', 'deposito en alabes', 'blade damage', 'blade crack', 'fouling', 'ensuciamiento'],
    category: 'Mecánica',
    simFault: 'unbalance',
    what: 'Álabe roto, agrietado o con acumulación de material. Cambia el balance del rotor y puede modular la frecuencia de paso de álabes.',
    machines: ['Ventiladores', 'Sopladores', 'Turbinas', 'Compresores axiales'],
    signs: [
      '1X que aumenta con el depósito o la pérdida de masa.',
      'BPF y armónicos que cambian.',
      'Modulación y ruido tonal.',
      'Diferencia entre álabes o entre rotores.'
    ],
    tips: [
      'Inspecciona los álabes y la carcasa.',
      'Compara la firma antes y después de limpiar.',
      'Revisa la pérdida de material y las grietas.'
    ],
    analysis: [
      'Confirma 1X y BPF.',
      'Relaciona con limpieza y carga.',
      'Descarta desbalance por otras causas.',
      'Inspecciona los álabes.'
    ],
    recommendations: [
      'Limpia o reemplaza los álabes dañados.',
      'Balancea el rotor.',
      'Corrige la causa del depósito.'
    ],
    orbit: {
      shape: 'Circular o elíptica',
      description: 'El depósito o la pérdida de masa se parece a un desbalance; la órbita no distingue la causa.',
      machines: ['Ventiladores', 'Sopladores', 'Turbinas']
    }
  },
  {
    key: 'estator',
    title: 'Falla de estator',
    aliases: ['estator', 'stator', 'cortocircuito de estator', 'devanado', 'aislamiento', 'bobinado', 'motor quemado'],
    category: 'Eléctrica',
    simFault: 'electrical',
    what: 'Cortocircuito entre espiras, aislamiento degradado o desbalance del devanado del estator. Genera 2×LF, calentamiento y desbalance de corriente.',
    machines: ['Motores', 'Generadores', 'Motores de bombas y ventiladores'],
    signs: [
      '2×LF y armónicos.',
      'Desbalance de corriente entre fases.',
      'Temperatura alta del devanado.',
      'Olor a aislamiento quemado.'
    ],
    tips: [
      'Mide resistencia de aislamiento y polarización.',
      'Compara corriente por fase.',
      'Usa termografía y análisis de corriente.'
    ],
    analysis: [
      'Confirma desbalance de corriente.',
      'Revisa aislamiento y temperatura.',
      'Descarta conexión floja.',
      'Consulta pruebas eléctricas.'
    ],
    recommendations: [
      'Rebobina o reemplaza el motor.',
      'Corrige la alimentación y las protecciones.',
      'Revisa la ventilación del motor.'
    ],
    orbit: {
      shape: 'Elíptica a 2X',
      description: 'La órbita puede mostrar 2X, pero la confirmación es eléctrica.',
      machines: ['Motores', 'Generadores']
    }
  },
  {
    key: 'zaranda',
    title: 'Zaranda vibratoria',
    aliases: ['zaranda', 'criba', 'screen', 'harnero', 'zaranda vibratoria', 'resorte roto', 'eje excentrico', 'malla'],
    category: 'Mecánica',
    simFault: 'looseness',
    what: 'Fallas típicas de zarandas: resortes rotos, eje excéntrico desgastado, rodamientos, mallas flojas o estructura agrietada. La vibración es la función del equipo, no una anomalía por sí sola.',
    machines: ['Zarandas vibratorias', 'Harneros', 'Cribas'],
    signs: [
      'Cambio del patrón de vibración respecto de la línea base.',
      'Armónicos y subarmónicos por soltura.',
      'Diferencia entre lados o entre resortes.',
      'Ruido de golpeteo y estructura agrietada.'
    ],
    tips: [
      'Compara la vibración de ambos lados y de cada apoyo.',
      'Revisa resortes, pernos y mallas.',
      'No interpretes la vibración de trabajo como falla: compara la tendencia.'
    ],
    analysis: [
      'Confirma el patrón y la simetría.',
      'Revisa resortes y estructura.',
      'Descarta rodamientos y eje excéntrico.',
      'Inspecciona mallas y pernos.'
    ],
    recommendations: [
      'Reemplaza resortes y pernos dañados.',
      'Corrige la estructura y las mallas.',
      'Revisa el eje excéntrico y los rodamientos.'
    ],
    orbit: {
      shape: 'Órbita de trabajo',
      description: 'La zaranda tiene una órbita elíptica o circular de trabajo; la falla se detecta por cambios y asimetrías.',
      machines: ['Zarandas vibratorias', 'Harneros']
    }
  },
  {
    key: 'freno-embrague',
    title: 'Freno y embrague',
    aliases: ['freno', 'brake', 'embrague', 'clutch', 'friccion', 'desgaste de freno', 'patinamiento'],
    category: 'Mecánica',
    simFault: null,
    what: 'Desgaste, desalineación o arrastre del freno o embrague. Genera fricción, calor y vibración en la transmisión.',
    machines: ['Transportadores', 'Chancadores', 'Molinos', 'Equipos con embrague'],
    signs: [
      'Vibración y ruido al accionar.',
      'Calentamiento y olor a fricción.',
      '1X y armónicos en la transmisión.',
      'Patinamiento o respuesta irregular.'
    ],
    tips: [
      'Revisa el estado de las pastillas o discos.',
      'Verifica la alineación y el juego.',
      'Mide temperatura después de accionar.'
    ],
    analysis: [
      'Relaciona la vibración con el accionamiento.',
      'Revisa temperatura y desgaste.',
      'Descarta desalineación del tren.',
      'Inspecciona el freno o embrague.'
    ],
    recommendations: [
      'Reemplaza pastillas o discos.',
      'Ajusta el juego y la alineación.',
      'Corrige la ventilación y el arrastre.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es diagnóstica; la evidencia está en la operación y la inspección.',
      machines: ['Transportadores', 'Chancadores']
    }
  },
  {
    key: 'aisladores',
    title: 'Aisladores y amortiguadores',
    aliases: ['aislador', 'amortiguador', 'isolator', 'damper', 'resorte', 'montura', 'vibracion estructural', 'base elastica'],
    category: 'Estructural',
    simFault: 'resonance',
    what: 'Aisladores o amortiguadores degradados que dejan pasar la vibración a la estructura o permiten resonancias.',
    machines: ['Bombas', 'Ventiladores', 'Compresores', 'Equipos sobre bases elásticas'],
    signs: [
      'Vibración alta en la estructura y baja en el equipo.',
      'Resonancia o amplificación.',
      'Deformación o rotura del aislador.',
      'Cambio de firma con la temperatura.'
    ],
    tips: [
      'Inspecciona el estado de los aisladores.',
      'Mide arriba y abajo del aislador.',
      'Revisa la frecuencia natural del sistema.'
    ],
    analysis: [
      'Compara equipo contra estructura.',
      'Confirma la resonancia.',
      'Descarta desbalance y soltura.',
      'Revisa la selección del aislador.'
    ],
    recommendations: [
      'Reemplaza los aisladores degradados.',
      'Corrige la selección y la instalación.',
      'Ajusta la masa o la rigidez.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita del eje no es diagnóstica; la evidencia está en la estructura.',
      machines: ['Bombas', 'Ventiladores', 'Compresores']
    }
  },
  {
    key: 'golpe-ariete',
    title: 'Golpe de ariete',
    aliases: ['golpe de ariete', 'water hammer', 'ariete', 'transitorio de presion', 'pico de presion', 'valvula'],
    category: 'Proceso',
    simFault: null,
    what: 'Transitorio de presión por cierre rápido de válvulas o cambios bruscos de caudal. Genera impactos, ruido y vibración de corta duración.',
    machines: ['Bombas', 'Tuberías', 'Válvulas', 'Sistemas de agua'],
    signs: [
      'Impacto y ruido al cerrar o abrir válvulas.',
      'Pico de presión y vibración transitoria.',
      'Vibración de banda ancha de corta duración.',
      'Fatiga en soportes y tuberías.'
    ],
    tips: [
      'Relaciona el evento con la operación de válvulas.',
      'Revisa tiempos de cierre y válvulas de alivio.',
      'Mide presión en la línea.'
    ],
    analysis: [
      'Confirma el transitorio de presión.',
      'Relaciona con la operación.',
      'Descarta cavitación y surge.',
      'Revisa la tubería y los soportes.'
    ],
    recommendations: [
      'Ajusta los tiempos de cierre.',
      'Instala acumuladores o válvulas de alivio.',
      'Refuerza los soportes.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita no es diagnóstica; la evidencia está en la presión y el evento operativo.',
      machines: ['Bombas', 'Tuberías']
    }
  },
  {
    key: 'crecimiento-termico',
    title: 'Crecimiento y distorsión térmica',
    aliases: ['crecimiento termico', 'thermal growth', 'distorsion termica', 'dilatacion', 'temperatura', 'alineacion en caliente'],
    category: 'Térmica',
    simFault: null,
    what: 'La máquina se dilata de forma desigual al calentarse. La alineación en frío deja de ser válida en operación y aparecen 1X y 2X.',
    machines: ['Bombas calientes', 'Turbinas', 'Compresores', 'Motores', 'Reductores'],
    signs: [
      'Vibración que aparece al alcanzar la temperatura de operación.',
      '1X y 2X que cambian entre frío y caliente.',
      'Diferencia de fase entre apoyos.',
      'La firma mejora al enfriar.'
    ],
    tips: [
      'Compara la vibración en frío y en caliente.',
      'Revisa el crecimiento térmico del fabricante.',
      'Alinea en caliente o compensa el offset.'
    ],
    analysis: [
      'Confirma la relación con la temperatura.',
      'Mide en frío y en caliente.',
      'Descarta desbalance y soltura.',
      'Revisa la alineación térmica.'
    ],
    recommendations: [
      'Compensa el crecimiento térmico en la alineación.',
      'Corrige la ventilación y el aislamiento.',
      'Revisa las cargas y las dilataciones.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita puede cambiar con la temperatura, pero la evidencia principal es la comparación frío-caliente.',
      machines: ['Bombas calientes', 'Turbinas', 'Compresores']
    }
  },
  {
    key: 'deposito-rotor',
    title: 'Depósito de material en el rotor',
    aliases: ['deposito', 'material en alabes', 'polvo', 'pulpa', 'pegado', 'acumulacion', 'fouling', 'ensuciamiento', 'desbalance por deposito'],
    category: 'Mecánica',
    simFault: 'unbalance',
    what: 'Acumulación de polvo, pulpa o material en álabes y tambores. Desplaza el centro de masa y produce un desbalance progresivo.',
    machines: ['Ventiladores', 'Tambores magnéticos', 'Poleas de cola', 'Rodillos', 'Sopladores'],
    signs: [
      '1X que crece con el tiempo.',
      'Diferencia entre álabes o lados.',
      'Vibración que baja después de limpiar.',
      'Depósito visible o pérdida de eficiencia.'
    ],
    tips: [
      'Compara la tendencia con el historial de limpieza.',
      'Revisa el rotor y los álabes.',
      'Limpia y vuelve a medir.'
    ],
    analysis: [
      'Confirma el 1X progresivo.',
      'Relaciona con la limpieza.',
      'Descarta pérdida de masa.',
      'Inspecciona el rotor.'
    ],
    recommendations: [
      'Limpia el rotor y los álabes.',
      'Corrige la causa del depósito.',
      'Balancea si la limpieza no basta.'
    ],
    orbit: {
      shape: 'Circular',
      description: 'El depósito produce un desbalance; la órbita es circular como en un desbalance clásico.',
      machines: ['Ventiladores', 'Tambores', 'Poleas']
    }
  },
{
    key: 'empalme-faja',
    title: 'Empalme de correa transportadora',
    aliases: ['empalme', 'empalme de correa', 'belt splice', 'union de correa', 'grapa', 'empalme vulcanizado', 'despegue de empalme', 'corte de correa'],
    category: 'Transporte',
    simFault: null,
    what: 'Unión vulcanizada, mecánica o con grapas que falla en una correa transportadora. El empalme golpea una vez por vuelta y puede despegarse, cortar la correa o dañar la polea.',
    machines: ['Correas transportadoras', 'Alimentadores de correa', 'Transportadores de pulpa'],
    signs: [
      'Pico a la frecuencia de paso del empalme (una vez por vuelta).',
      'Impacto repetitivo en la polea y en los rodillos cercanos.',
      'Vibración que sube con la velocidad de la correa.',
      'Despegue, golpeteo, polvo de caucho o grapas sueltas.'
    ],
    tips: [
      'Marca el empalme y calcula su frecuencia: una vez por vuelta del tambor.',
      'Mide sobre la polea motriz y en los rodillos próximos al empalme.',
      'Inspecciona el empalme con la correa detenida y bloqueada.'
    ],
    analysis: [
      'Confirma el pico una vez por vuelta.',
      'Compara con la línea base y con la tensión de la correa.',
      'Descarta rodillos y poleas.',
      'Inspecciona el empalme y su alineación.'
    ],
    recommendations: [
      'Rehacer el empalme y vulcanizar según el fabricante.',
      'Verificar tensión, alineación y limpieza de la polea.',
      'Revisar el empalme en cada parada programada.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita del eje no es diagnóstica; la evidencia está en la correa, el empalme y la polea.',
      machines: ['Correas transportadoras']
    }
  },
  {
    key: 'rodillo-loco',
    title: 'Rodillo de correa (polín)',
    aliases: ['rodillo', 'polin', 'idler', 'rodillo loco', 'roller', 'rodillo de retorno', 'rodillo de carga', 'rodamiento de rodillo'],
    category: 'Transporte',
    simFault: 'bearingOuter',
    what: 'Rodillo trabado, desgastado o con rodamiento dañado. Aumenta la resistencia al movimiento, calienta, daña la correa y genera vibración localizada.',
    machines: ['Correas transportadoras', 'Alimentadores', 'Transportadores'],
    signs: [
      'Ruido y vibración localizada en el rodillo.',
      'Frecuencias de rodamiento del rodillo.',
      'Rodillo que no gira o gira irregular.',
      'Calentamiento y desgaste de la correa.'
    ],
    tips: [
      'Gira el rodillo a mano con el equipo detenido y bloqueado.',
      'Escucha y mide temperatura en cada rodillo.',
      'Revisa alineación y carga de la correa.'
    ],
    analysis: [
      'Confirma el rodillo con vibración local.',
      'Revisa la frecuencia de giro del rodillo.',
      'Descarta empalme y polea.',
      'Inspecciona el rodamiento y el sello.'
    ],
    recommendations: [
      'Reemplaza el rodillo dañado.',
      'Alinea y ajusta la carga de la correa.',
      'Usa rodillos sellados y programa su revisión.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita del eje principal no es diagnóstica; la evidencia está en el rodillo y su rodamiento.',
      machines: ['Correas transportadoras']
    }
  },
  {
    key: 'desgaste-carcasa',
    title: 'Desgaste de carcasa de bomba',
    aliases: ['desgaste de carcasa', 'carcasa de bomba', 'voluta', 'casing wear', 'erosion de carcasa', 'desgaste de voluta', 'holgura de carcasa'],
    category: 'Proceso',
    simFault: null,
    what: 'Erosión de la voluta y la carcasa por pulpa abrasiva. Aumenta la holgura con el impulsor, baja la eficiencia y cambia la firma hidráulica.',
    machines: ['Bombas de pulpa', 'Bombas centrífugas', 'Bombas de lodo'],
    signs: [
      'Pérdida de presión y caudal.',
      'Vibración de banda ancha.',
      'BPF y 1X que cambian con el desgaste.',
      'Desgaste visible y holgura entre impulsor y carcasa.'
    ],
    tips: [
      'Sigue la curva de la bomba y compara con la línea base.',
      'Mide la holgura entre impulsor y carcasa.',
      'Revisa espesores y desgaste en la voluta.'
    ],
    analysis: [
      'Relaciona la vibración con presión y caudal.',
      'Confirma BPF y banda ancha.',
      'Descarta cavitación y recirculación.',
      'Inspecciona la carcasa y el impulsor.'
    ],
    recommendations: [
      'Reemplaza o recubre la carcasa.',
      'Ajusta la holgura impulsor-carcasa.',
      'Corrige el punto de operación y la abrasividad.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es diagnóstica; la evidencia está en la curva de la bomba, la holgura y la inspección.',
      machines: ['Bombas de pulpa', 'Bombas centrífugas']
    }
  },
  {
    key: 'obstruccion',
    title: 'Obstrucción y taponamiento',
    aliases: ['obstruccion', 'taponamiento', 'plugging', 'chute tapado', 'ciclon tapado', 'tuberia tapada', 'bloqueo', 'atasco'],
    category: 'Proceso',
    simFault: null,
    what: 'Acumulación de material en chutes, ciclones, tuberías o bombas. Restringe el flujo, cambia la carga y puede generar vibración, ruido y sobrecarga.',
    machines: ['Chutes', 'Ciclones', 'Tuberías', 'Bombas de pulpa', 'Correas'],
    signs: [
      'Caída de caudal y presión.',
      'Vibración y ruido irregular.',
      'Fluctuación de corriente y torque.',
      'Nivel o presión anormal en el proceso.'
    ],
    tips: [
      'Revisa niveles, presiones y caudal.',
      'Inspecciona chutes, ciclones y tuberías.',
      'Compara con la condición normal de operación.'
    ],
    analysis: [
      'Relaciona la vibración con el proceso.',
      'Descarta una falla mecánica.',
      'Ubica el punto de obstrucción.',
      'Confirma con inspección y instrumentación.'
    ],
    recommendations: [
      'Despeja la obstrucción con procedimiento seguro.',
      'Corrige humedad, granulometría y diseño.',
      'Instala detectores de nivel o vibradores.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita del eje no es diagnóstica; la evidencia está en caudal, presión y nivel.',
      machines: ['Chutes', 'Ciclones', 'Bombas de pulpa']
    }
  },
  {
    key: 'desgaste-revestimiento',
    title: 'Desgaste de revestimientos',
    aliases: ['revestimiento', 'liner', 'desgaste de revestimiento', 'coraza', 'revestimiento de molino', 'revestimiento de chancador', 'placa de desgaste'],
    category: 'Mecánica',
    simFault: null,
    what: 'Desgaste de liners y placas de sacrificio en molinos, chancadores y chutes. Cambia la geometría, la carga y la eficiencia, y puede exponer la carcasa.',
    machines: ['Molinos', 'Chancadores', 'HPGR', 'Tolvas', 'Chutes'],
    signs: [
      'Aumento de vibración y ruido.',
      'Pérdida de eficiencia y de producción.',
      'Cambio de carga y potencia.',
      'Desgaste visible o espesor bajo.'
    ],
    tips: [
      'Mide espesores en puntos fijos.',
      'Relaciona el desgaste con tonelaje y potencia.',
      'Inspecciona en cada parada programada.'
    ],
    analysis: [
      'Confirma la tendencia de desgaste.',
      'Descarta desbalance y soltura.',
      'Revisa espesores y geometría.',
      'Programa el cambio antes de exponer la carcasa.'
    ],
    recommendations: [
      'Reemplaza los revestimientos.',
      'Ajusta la carga y el régimen de operación.',
      'Revisa el diseño y el material del liner.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es diagnóstica; la evidencia está en espesores, eficiencia y potencia.',
      machines: ['Molinos', 'Chancadores', 'HPGR']
    }
  },
  {
    key: 'corona-pinon',
    title: 'Corona y piñón de molino',
    aliases: ['corona', 'pinon', 'girth gear', 'corona de molino', 'pinon de molino', 'engranaje de molino', 'desgaste de corona', 'backlash'],
    category: 'Engranajes',
    simFault: 'gear',
    what: 'Desgaste, desalineación o falta de backlash entre la corona y el piñón de un molino. Genera GMF, bandas laterales, ruido y temperatura.',
    machines: ['Molinos', 'Chancadores', 'Reductores', 'Hornos'],
    signs: [
      'GMF y bandas laterales.',
      '1X de la corona.',
      'Ruido y temperatura en la transmisión.',
      'Desgaste en el flanco del diente.'
    ],
    tips: [
      'Calcula la GMF con el número de dientes.',
      'Revisa backlash y patrón de contacto.',
      'Analiza el aceite por partículas.'
    ],
    analysis: [
      'Confirma GMF y bandas laterales.',
      'Revisa 1X de la corona.',
      'Descarta excentricidad y eje doblado.',
      'Inspecciona el contacto y el backlash.'
    ],
    recommendations: [
      'Ajusta alineación y backlash.',
      'Reemplaza corona o piñón según desgaste.',
      'Corrige la lubricación y la limpieza.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no diagnostica la corona; la evidencia está en la GMF, las bandas laterales y la inspección.',
      machines: ['Molinos', 'Chancadores']
    }
  },
  {
    key: 'rastras-espesador',
    title: 'Rastras y tracción de espesador',
    aliases: ['rastras', 'espesador', 'thickener', 'rake', 'traccion', 'puente', 'drive de espesador', 'torque de rastras'],
    category: 'Mecánica',
    simFault: null,
    what: 'Sobrecarga, desalineación o falla de la tracción de un espesador. El torque sube, el puente vibra y las rastras pueden arrastrar o dañarse.',
    machines: ['Espesadores', 'Clarificadores', 'Rastras'],
    signs: [
      'Torque alto y alarma de tracción.',
      'Vibración en el puente.',
      'Ruido en el reductor.',
      'Rastras arrastrando o desalineadas.'
    ],
    tips: [
      'Vigila torque y corriente de la tracción.',
      'Revisa el puente, el reductor y la corona.',
      'Inspecciona rastras y cadenas.'
    ],
    analysis: [
      'Relaciona la vibración con torque y nivel.',
      'Descarta obstrucción y exceso de lodos.',
      'Revisa reductor y rodamientos.',
      'Inspecciona rastras y estructura.'
    ],
    recommendations: [
      'Ajusta la carga y el nivel de lodos.',
      'Corrige la alineación del puente y la tracción.',
      'Reemplaza componentes dañados.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita del eje no es diagnóstica; la evidencia está en torque, corriente y estructura.',
      machines: ['Espesadores', 'Clarificadores']
    }
  },
  {
    key: 'ciclon-desgaste',
    title: 'Desgaste de ciclón',
    aliases: ['ciclon', 'cyclone', 'desgaste de ciclon', 'apex', 'vortex finder', 'clasificador', 'hidrociclon'],
    category: 'Proceso',
    simFault: null,
    what: 'Desgaste del apex, del vortex finder o de la carcasa del ciclón. Cambia el corte granulométrico, la presión y la carga circulante.',
    machines: ['Ciclones', 'Hidrociclones', 'Clasificadores'],
    signs: [
      'Corte granulométrico deficiente.',
      'Vibración y ruido.',
      'Desgaste visible en apex o carcasa.',
      'Pérdida de presión y cambios de caudal.'
    ],
    tips: [
      'Revisa apex y vortex finder.',
      'Mide espesores y compara con el diseño.',
      'Compara la clasificación con la línea base.'
    ],
    analysis: [
      'Relaciona con granulometría y presión.',
      'Descarta obstrucción.',
      'Inspecciona el ciclón y sus revestimientos.',
      'Revisa la alimentación y el caudal.'
    ],
    recommendations: [
      'Reemplaza apex y revestimientos.',
      'Ajusta la presión y el caudal de alimentación.',
      'Revisa la granulometría y la carga circulante.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita del eje no es diagnóstica; la evidencia está en presión, granulometría y desgaste.',
      machines: ['Ciclones', 'Hidrociclones']
    }
  },
  {
    key: 'grieta-soldadura',
    title: 'Grieta en soldadura y estructura',
    aliases: ['grieta', 'soldadura', 'crack', 'fatiga estructural', 'grieta estructural', 'weld crack', 'estructura agrietada', 'fisura'],
    category: 'Estructural',
    simFault: null,
    what: 'Grieta por fatiga en soldaduras, soportes, puentes o bastidores. La estructura pierde rigidez y puede amplificar la vibración o fallar.',
    machines: ['Chutes', 'Soportes', 'Puentes', 'Bastidores', 'Tuberías'],
    signs: [
      'Vibración y ruido estructural.',
      'Grieta visible o pintura descascarada.',
      'Cambio de frecuencia natural.',
      'Fatiga en la unión soldada.'
    ],
    tips: [
      'Haz inspección visual y END en uniones críticas.',
      'Mide vibración antes y después de la reparación.',
      'Revisa concentradores de tensión y cambios de sección.'
    ],
    analysis: [
      'Confirma la grieta con END.',
      'Relaciona con la excitación y la resonancia.',
      'Descarta una causa mecánica puntual.',
      'Evalúa la reparación estructural.'
    ],
    recommendations: [
      'Repara con soldadura calificada y procedimiento.',
      'Refuerza la unión y elimina concentradores.',
      'Corrige la fuente de vibración.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita del eje no es diagnóstica; la evidencia está en la inspección estructural y el END.',
      machines: ['Chutes', 'Soportes', 'Puentes']
    }
  },
  {
    key: 'valvula-desgaste',
    title: 'Válvula desgastada o que no cierra',
    aliases: ['valvula', 'valve', 'desgaste de valvula', 'fuga interna', 'valvula que no cierra', 'asiento de valvula', 'control valve'],
    category: 'Proceso',
    simFault: null,
    what: 'Desgaste del asiento, obturador o actuador de una válvula. Genera fuga interna, pérdida de presión, ruido y vibración en la línea.',
    machines: ['Bombas', 'Tuberías', 'Compresores', 'Sistemas de control'],
    signs: [
      'Fuga y pérdida de presión.',
      'Ruido y cavitación en la válvula.',
      'Vibración en la línea.',
      'Actuación irregular o histeresis.'
    ],
    tips: [
      'Revisa la curva y el lazo de control.',
      'Mide presión antes y después de la válvula.',
      'Inspecciona asiento, obturador y actuador.'
    ],
    analysis: [
      'Relaciona la vibración con presión y caudal.',
      'Descarta obstrucción.',
      'Revisa el actuador y la instrumentación.',
      'Inspecciona la válvula.'
    ],
    recommendations: [
      'Reemplaza asiento y obturador.',
      'Ajusta o reemplaza el actuador.',
      'Corrige la erosión y la cavitación.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita del eje no es diagnóstica; la evidencia está en presión, caudal y control.',
      machines: ['Bombas', 'Tuberías', 'Compresores']
    }
  },
{
    key: 'desvio-faja',
    title: 'Desvío de correa (mistracking)',
    aliases: ['desvio de correa', 'mistracking', 'correa desviada', 'correa fuera de centro', 'tracking', 'desalineacion de correa', 'correa se sale', 'tambor desalineado'],
    category: 'Transporte',
    simFault: null,
    what: 'La correa transportadora se desplaza hacia un lado y roza la estructura. Suele originarse en poleas o tambores desalineados, carga descentrada o rodillos mal ajustados.',
    machines: ['Correas transportadoras', 'Alimentadores', 'Transportadores'],
    signs: [
      'Borde de la correa fuera del tambor.',
      'Roce con la estructura o los guardas.',
      'Vibración lateral y desgaste desigual.',
      'Polvo de caucho en un solo borde.'
    ],
    tips: [
      'Revisa la alineación de poleas y tambores.',
      'Revisa si la carga entra descentrada.',
      'Ajusta rodillos guía y revisa el empalme.'
    ],
    analysis: [
      'Confirma el desvío de forma visual.',
      'Revisa alineación, carga y rodillos.',
      'Descarta empalme y rodillo trabado.',
      'Corrige el tracking y vuelve a medir.'
    ],
    recommendations: [
      'Alinea poleas y tambores.',
      'Centra la carga en la correa.',
      'Ajusta rodillos y guías laterales.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita del eje no es diagnóstica; la evidencia está en el recorrido y el roce de la correa.',
      machines: ['Correas transportadoras']
    }
  },
  {
    key: 'celda-flotacion',
    title: 'Celda de flotación',
    aliases: ['celda de flotacion', 'flotacion', 'agitador', 'rotor de flotacion', 'estator de flotacion', 'aireacion', 'espuma', 'celda'],
    category: 'Proceso',
    simFault: null,
    what: 'Fallas del agitador, rotor, estator o sistema de aireación de una celda de flotación. Cambian la dispersión de aire, la espuma y la recuperación.',
    machines: ['Celdas de flotación', 'Columnas de flotación', 'Agitadores'],
    signs: [
      'Vibración del agitador.',
      'Pérdida de aireación o espuma irregular.',
      'Desgaste de rotor y estator.',
      'Ruido y sobrecarga del motor.'
    ],
    tips: [
      'Revisa aire, nivel y dosificación.',
      'Inspecciona rotor, estator y difusores.',
      'Revisa rodamientos y transmisión.'
    ],
    analysis: [
      'Relaciona la vibración con aire y nivel.',
      'Descarta obstrucción.',
      'Revisa el agitador y su alineación.',
      'Inspecciona rotor y estator.'
    ],
    recommendations: [
      'Reemplaza rotor y estator desgastados.',
      'Ajusta aire, nivel y dosificación.',
      'Revisa rodamientos y transmisión.'
    ],
    orbit: {
      shape: 'No aplica',
      description: 'La órbita del eje no es diagnóstica; la evidencia está en aireación, espuma y desgaste.',
      machines: ['Celdas de flotación', 'Agitadores']
    }
  },
  {
    key: 'compresor-tornillo',
    title: 'Compresor de tornillo',
    aliases: ['compresor de tornillo', 'screw compressor', 'tornillo', 'rotor de tornillo', 'compresor', 'aceite de compresor', 'separador'],
    category: 'Proceso',
    simFault: null,
    what: 'Desgaste de rotores, falla de rodamientos o lubricación deficiente en un compresor de tornillo. Aumenta la temperatura de descarga y baja el caudal.',
    machines: ['Compresores de tornillo', 'Compresores de aire', 'Compresores de proceso'],
    signs: [
      'Vibración y ruido.',
      'Temperatura alta de descarga.',
      'Pérdida de presión y caudal.',
      'Aceite contaminado o con partículas.'
    ],
    tips: [
      'Vigila temperatura y presión de descarga.',
      'Analiza el aceite y revisa los filtros.',
      'Revisa rodamientos, acople y alineación.'
    ],
    analysis: [
      'Relaciona la vibración con temperatura y presión.',
      'Descarta filtro o enfriador obstruido.',
      'Revisa rotores y rodamientos.',
      'Confirma con análisis de aceite.'
    ],
    recommendations: [
      'Reemplaza rodamientos o rotores dañados.',
      'Corrige la lubricación y los filtros.',
      'Limpia o repara el enfriador.'
    ],
    orbit: {
      shape: 'No concluyente',
      description: 'La órbita no es diagnóstica; la evidencia está en temperatura, presión, aceite y ruido.',
      machines: ['Compresores de tornillo']
    }
  }
];

const rad = (deg) => (deg * Math.PI) / 180;

export function orbitPoints(components, scale = 1, turns = 6, n = 720) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const th = (2 * Math.PI * turns * i) / n;
    let x = 0;
    let y = 0;
    for (const c of components) {
      x += c.x * Math.cos(c.h * th + rad(c.px));
      y += c.y * Math.cos(c.h * th + rad(c.py));
    }
    pts.push({ x: Number((x * scale).toFixed(4)), y: Number((y * scale).toFixed(4)) });
  }
  return pts;
}

export const HEALTHY_ORBIT = {
  shape: 'Circular pequeña',
  description: 'Referencia sin falla: órbita casi circular, de radio pequeño y estable, con 1X residual.',
  components: [{ h: 1, x: 0.2, y: 0.2, px: 0, py: 90 }],
  machines: ['Referencia']
};
