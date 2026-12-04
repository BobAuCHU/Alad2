import Icone from '../../ui/Icone';

/** Le navigateur bloque le son tant qu'on n'a pas cliqué : un clic sur ce voile débloque tout. */
export default function ActiverSon({ titre, detail, onActiver }: { titre: string; detail: string; onActiver: () => void }) {
  return (
    <button className="voile-son" onClick={onActiver} autoFocus>
      <span className="voile-son-carte">
        <Icone nom="hautparleur" taille="3.2rem" />
        <strong>{titre}</strong>
        <span>{detail}</span>
        <span className="voile-son-cta">Cliquer n’importe où</span>
      </span>
    </button>
  );
}

/** Vrai si la page a déjà reçu un clic (navigation interne depuis l'accueil, par exemple). */
export const dejaActive = () =>
  !!(navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
